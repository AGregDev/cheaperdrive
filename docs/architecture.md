# Architecture

This page shows how cheaperdrive fits together. It covers the parts, the main request flows and the scheduled jobs. The decisions behind it live in ADRs; see the index in [decisions/README.md](decisions/README.md). The product brief is [PRODUCT.md](../PRODUCT.md).

## Overview

cheaperdrive is one Cloudflare Worker per family. The Worker serves the React PWA as static assets and a Hono JSON API. It keeps metadata in D1 and file bytes in one bucket: the R2 binding by default, or an S3-compatible bucket (Backblaze B2 recommended). While files move from one bucket to another, it uses both. Cloudflare Access sits in front of the whole hostname, except the share-link path `/s/*`.

Three rules shape everything below:

- **The Worker does little CPU work.** Workers Free gives 10 ms of CPU per request; time spent waiting on the network does not count ([Workers limits](https://developers.cloudflare.com/workers/platform/limits/)). So the Worker streams bytes and never hashes file content. Clients compute BLAKE3 hashes.
- **The bucket is the source of truth for bytes.** Objects sit at plain keys (`files/<id>`, `versions/<id>/<versionId>`), and a scheduled job writes `manifest.json` so the bucket alone can be restored. See ADR 0006 (object keys and manifest): [decisions/0006-object-keys-and-manifest.md](decisions/0006-object-keys-and-manifest.md).
- **Every API request is authenticated; share links never are.** The Worker validates the Access JWT itself on `/api/*` and does not rely on Access alone. It never reads an Access JWT on `/s/*`.

## Components

```mermaid
flowchart LR
  B["Browser PWA (family member)"]
  C["Rust CLI (backup, export)"]
  V["Anonymous visitor with a share link"]

  subgraph CF["Cloudflare account"]
    A["Cloudflare Access"]
    subgraph W["Worker"]
      S["Static assets (PWA)"]
      H["Hono API (/api/*)"]
      SH["Share pages (/s/*)"]
      T["Cron Triggers"]
    end
    D[("D1 metadata")]
  end

  K[("Bucket: R2 binding or S3-compatible (B2)")]
  M["manifest.json"]

  B -->|"HTTPS, Access login"| A
  C -->|"HTTPS, the person's sign-in"| A
  V -->|"HTTPS, /s/* bypass"| A
  A -->|"Cf-Access-Jwt-Assertion"| H
  A --> S
  A -->|"no JWT on /s/*"| SH
  H --> D
  SH --> D
  T --> D
  H -->|"stream parts and ranges"| K
  SH -->|"stream download"| K
  T -->|"write, purge"| K
  K --- M
```

- **Worker.** One script, one deploy. Routes: static assets, `/api/*` for the app and the CLI, `/s/*` for share links, and a `scheduled()` handler for Cron Triggers. Static assets are matched before the Worker runs, unless `run_worker_first` is set ([routing docs](https://developers.cloudflare.com/workers/static-assets/routing/worker-script/)). Assets are public, open-source code with no user data, so serving them without a JWT check is fine. But in single-page-app mode, a browser navigation that matches no asset gets `index.html` without the Worker running. Opening `/s/<token>` or clicking a download link under `/api/` is such a navigation. So `run_worker_first` must list `/api/*` and `/s/*`; to verify in Phase 4.
- **D1** holds the folder tree, names, versions, sessions, share links, settings and activity. The schema is ADR 0019: [decisions/0019-d1-schema.md](decisions/0019-d1-schema.md).
- **Bucket.** A `StorageAdapter` interface has two implementations: the R2 binding, and S3-compatible requests signed with aws4fetch. Part bodies are not hashed in the Worker (`UNSIGNED-PAYLOAD`). There are no presigned URLs; all bytes pass through the Worker. See ADR 0005 (storage backends): [decisions/0005-storage-backends.md](decisions/0005-storage-backends.md).
- **Clients.** The PWA and the Rust CLI share one BLAKE3 crate (native in the CLI, WASM in the browser).
- **Web app look.** The PWA's components live in `apps/web/src/ui/`, built on React Aria and styled only with the tokens in `apps/web/src/design/tokens.css`. Its design system (palette, type, components and named rules) is recorded in [DESIGN.md](../DESIGN.md). A strict CSP means no inline styles: every size comes from a class or a token.
- **Cron Triggers.** Workers Free allows 5 Cron Triggers per account, Paid 1,000 ([limits](https://developers.cloudflare.com/workers/platform/limits/)). cheaperdrive uses three (every minute for [moving files](#moving-files-between-buckets), hourly and daily), so a family can still run other Workers.

## Auth

ADRs: 0024 (connected PCs) [decisions/0024-connected-pcs.md](decisions/0024-connected-pcs.md), 0003 (Cloudflare Access auth) [decisions/0003-auth-with-cloudflare-access.md](decisions/0003-auth-with-cloudflare-access.md), 0007 (family accounts) [decisions/0007-family-accounts.md](decisions/0007-family-accounts.md), 0016 (owner is first login) [decisions/0016-owner-is-the-first-valid-login.md](decisions/0016-owner-is-the-first-valid-login.md).

```mermaid
sequenceDiagram
  participant B as Browser or CLI
  participant A as Cloudflare Access
  participant W as Worker
  participant J as Access certs endpoint
  participant D as D1

  alt Browser
    B->>A: open app
    A->>B: sign in with the identity provider
    B->>A: request with CF_Authorization cookie
  else CLI
    B->>A: request with an OAuth access token from the person's browser sign-in
  end
  A->>W: request plus Cf-Access-Jwt-Assertion, none on /s/*
  alt path is /s/*
    W->>W: share-link checks only, never reads the JWT
  else DEV_ACCESS_EMAIL set and host is localhost, 127.0.0.1 or [::1]
    W->>W: local dev only, that email is the signed-in user
  else ACCESS_TEAM_DOMAIN or ACCESS_AUD missing or invalid
    W-->>B: 503 access_not_configured
  else
    W->>W: find signing key by kid in the in-memory JWKS cache
    opt kid unknown or cache stale
      W->>J: GET /cdn-cgi/access/certs
      J-->>W: public keys
    end
    W->>W: verify RS256 signature, aud, iss, exp and nbf, else 401 unauthenticated
  end
  alt identity has an email (person)
    W->>D: find user by lower-case email
    opt first valid login for this email
      W->>D: one batch: insert user (owner if no owner yet) and home folder, log event
    end
    W->>W: 403 account_disabled if the owner disabled the account
    opt request has a Cheaperdrive-Device key (connected PC)
      W->>D: find this person's PC by the key's hash
      W->>W: 403 device_disconnected if unknown or disconnected
    end
  else JWT has common_name and no email (service token)
    W->>W: 403 forbidden
  end
  W-->>B: response, or 401, 403 or 503 with an ErrorBody
```

- **Where the check runs.** `wrangler.jsonc` sends `/api/*` and `/s/*` to the Worker first; every other path is a static asset, served without the Worker. Assets are public, open-source code with no user data. The Worker checks the JWT on every `/api/*` request, except `GET /api/health`, which answers without sign-in. It never checks it on `/s/*`, which Access bypasses (see [Share links](#share-links)).
- **Not configured.** Until the owner sets the `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` secrets, the Worker answers every API request except the health check with `503 access_not_configured`, and the app says "Access is not set up". The owner's guide is [setup/access.md](setup/access.md).
- **Validation.** The JWT comes in the `Cf-Access-Jwt-Assertion` header. The Worker checks the RS256 signature against the team's keys at `https://<team>.cloudflareaccess.com/cdn-cgi/access/certs`, then `aud` (the application's AUD tag) and `iss` (the team domain). Cloudflare recommends the header over the `CF_Authorization` cookie, because the cookie is not guaranteed to reach the origin ([validate JWTs](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/)). A request without a valid JWT gets `401 unauthenticated`, including requests that reach the Worker through a hostname with no Access application. The `workers.dev` address stays on, because many families have no other address; the JWT check is what protects it (ADR 0003).
- **First login.** The first valid request with an email creates the user and a private home folder named after the email's local part, in one D1 batch. The very first user becomes the owner, later ones members. A disabled account gets `403 account_disabled`.
- **Local dev identity.** When the Worker variable `DEV_ACCESS_EMAIL` is set and the request host is exactly `localhost`, `127.0.0.1` or `[::1]`, that email is the signed-in user and no JWT is needed. Any other host ignores it. It lives only in a developer's own `.dev.vars` and in the e2e server script, never in `wrangler.jsonc` or `.dev.vars.example`, which the Deploy button turns into deploy form fields.
- **The app.** The web app calls `GET /api/me` once on load and shows a screen for each outcome: signed in, `401`, `403 account_disabled`, `403 forbidden`, `503 access_not_configured`, or any other failure with a retry button. Sign out, in the account menu, loads Access's `/cdn-cgi/access/logout` as a full page.
- **Key cache.** Access rotates signing keys every 6 weeks by default; old keys stay valid for 7 days after rotation (same page). The Worker caches the key set per isolate and refetches when it sees an unknown `kid`, at most once per short interval, so a flood of bad tokens cannot hammer the certs endpoint.
- **Service tokens.** A service-token JWT has no `email`; `sub` is an empty string; `common_name` holds the token's Client ID ([application token](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/application-token/)). cheaperdrive does not use them: the Worker answers every service token with `403`. PCs use the person's own sign-in instead ([Connected PCs](#connected-pcs)).
- **Owner.** The first valid login becomes the owner. The insert picks the role in the same statement, and a partial unique index allows only one owner row, so two first logins at once cannot both win. The setup guide allows only the owner's email in Access until the owner has signed in once.
- **CSRF.** State-changing routes accept only `application/json` or `application/octet-stream` bodies. Both force a CORS preflight, and the Worker sends no CORS headers. The Worker also rejects requests whose `Origin` is not the app's own origin, or whose `Sec-Fetch-Site` is present and not `same-origin`.
- **App shell headers.** `apps/web/public/_headers` gives every static asset a Content-Security-Policy (`default-src 'self'`, `'wasm-unsafe-eval'` for the BLAKE3 module, `frame-ancestors 'none'`, and only the two hashed `<style>` elements React Aria adds), `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` and `nosniff`. Workers Static Assets apply the file; Worker responses set their own headers. zod runs with `jitless`, so nothing needs `'unsafe-eval'`. The e2e tests fail on any policy violation, in the page or the hash worker.

## Upload

ADRs: 0005 (storage backends), 0006 (object keys and manifest), 0008 (versions and trash) [decisions/0008-versions-and-trash.md](decisions/0008-versions-and-trash.md).

```mermaid
sequenceDiagram
  participant C as Browser or CLI
  participant W as Worker
  participant D as D1
  participant K as Bucket

  C->>W: POST /api/uploads with folder, name, size, type, onConflict
  W->>D: check folder permission and name
  opt two or more parts
    W->>K: create multipart upload
    K-->>W: uploadId
  end
  W->>D: insert session only if bytes_used plus reserved plus size fits quota
  W-->>C: sessionId, partSize, partCount
  par hash while uploading
    C->>C: BLAKE3 of the file in a Web Worker
  end
  loop each part
    C->>W: PUT /api/uploads/id/parts/n with the part body
    W->>K: upload part as a stream (one put when there is one part)
    K-->>W: etag
    W->>D: upsert part number, size, etag
  end
  Note over C,W: the connection drops
  C->>W: GET /api/uploads/id
  W->>D: read stored parts
  W-->>C: parts already stored
  C->>W: PUT only the missing parts
  C->>W: POST /api/uploads/id/complete with the hash
  W->>D: read parts
  W->>K: complete multipart upload with the part list
  W->>D: one batch, guarded by the quota: file and version rows, bytes_used, activity event, session done
  W-->>C: the new file
```

- **Part size.** R2 needs at least 5 MiB per part except the last, all parts except the last the same size, and at most 10,000 parts ([R2 multipart](https://developers.cloudflare.com/r2/objects/multipart-objects/)). The Worker request body limit is 100 MB on Free and Pro ([limits](https://developers.cloudflare.com/workers/platform/limits/)). The server picks the part size at session start: the smallest whole number of MiB that keeps the count at 10,000 or fewer, at least 8 MiB, at most 95 MiB. That caps one file at about 928 GiB. The Worker rejects a part whose `Content-Length` does not match.
- **Resume.** The R2 binding has `uploadPart`, `abort` and `complete`, but no call to list parts ([R2 Workers API](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/)). So the Worker stores each part's number, size and ETag in D1 (`upload_parts`). `resumeMultipartUpload` does not check that the uploadId is valid (same page), so the Worker trusts only the uploadId stored in the session row. A re-sent part overwrites the stored row.
- **Quota.** The quota check runs twice: at session start with the declared size (plus the declared sizes of the user's other active sessions), and at completion with the sum of the stored part sizes. Each check is one conditional SQL statement, so two sessions cannot both slip past the limit. If the session insert fails the quota check, the Worker aborts the multipart upload it just created.
- **Small and empty files.** A file of one part goes to the bucket with one put, without a multipart upload; its session has no uploadId. An empty file has no parts: completion writes the empty object.
- **Same name.** `onConflict` is `fail` (the default: 409 `name_conflict`) or `rename`, which stores `name (2).ext`, `name (3).ext` and so on. The check runs at start and again at completion, where the unique index decides. After a 409 at completion the session stays active, so the client can complete again with `rename` or cancel.
- **Order of writes.** Bytes go to the bucket first, then D1 commits. A crash in between leaves an orphan object, never a D1 row that points at nothing. The hourly job aborts expired sessions and their multipart uploads. R2 itself aborts incomplete multipart uploads after 7 days by default (R2 multipart page), so sessions expire after 6 days.
- **Hash.** The client sends its BLAKE3 hash with the completion, so the upload starts at once while a Web Worker hashes the file in parallel. The browser and the CLI use the same Rust crate (`crates/hash`, built to WebAssembly for the browser). The Worker records the hash but cannot check it (no hashing in the Worker). The CLI export command can verify hashes when it downloads.
- **Known length.** R2 needs a stream of known length. The Worker pipes each part body through a `FixedLengthStream` of the part's size, so a short or long body fails the write.

## Download and preview

ADR 0018 (preview isolation): [decisions/0018-preview-isolation.md](decisions/0018-preview-isolation.md).

```mermaid
sequenceDiagram
  participant B as Browser
  participant W as Worker
  participant D as D1
  participant K as Bucket

  B->>W: GET /api/files/id/raw with Range bytes=0-1048575
  W->>D: check permission, read current version and object key
  W->>K: get object with the range
  alt range satisfiable
    K-->>W: partial body stream
    W-->>B: 206 Partial Content with Content-Range, streamed
  else range not satisfiable
    W-->>B: 416 Range Not Satisfiable
  end
  Note over W,B: headers on every raw response
  Note over W,B: Content-Disposition attachment, CSP sandbox and default-src none, nosniff
  B->>B: preview with img, video, escaped text or PDF.js
```

- **Streaming.** The Worker pipes the bucket's body stream into the response. It never buffers a whole file. Range requests make video seeking work. The R2 binding `get()` takes a `range` option ([R2 Workers API](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/)). The Worker checks the range against the size stored in D1 and answers 416 itself, with `Content-Range: bytes */<size>`. The S3 adapter forwards the `Range` header on a signed GET.
- **One range only.** `bytes=a-b`, `bytes=a-` and `bytes=-n` get 206. A multi-range, reversed or malformed request gets the full body with 200; HTTP lets a server ignore `Range`. Any range on an empty file gets 416. `If-Range` is not supported yet.
- **HEAD.** Hono runs the GET handler for HEAD and drops the body; the handler skips the bucket read.
- **Headers.** Every raw response sends `Content-Disposition: attachment`, `Content-Security-Policy: sandbox; default-src 'none'` and `X-Content-Type-Options: nosniff`. So an uploaded HTML or SVG file cannot run script in the app's origin, even if opened directly.
- **Previews.** The app shows previews only through safe elements: `<img>`, `<video>`, text inserted as escaped text, and PDF.js. `Content-Disposition` does not stop `<img>` or `<video>` from loading the bytes.
- **Caching.** Raw responses carry `Cache-Control: private, no-cache` and the version id as a strong ETag, so shared caches never keep a family file and the browser revalidates. A matching `If-None-Match` gets 304. Every other `/api/*` response, errors included, sends `Cache-Control: no-store`.
- **File name.** `Content-Disposition: attachment; filename="<ASCII fallback>"; filename*=UTF-8''<percent-encoded>` (RFC 6266 and RFC 8187). The fallback replaces non-printable ASCII, quotes, backslashes and `%` with `_`.

## Share links

ADR 0017 (share links on a path): [decisions/0017-share-links-on-a-path.md](decisions/0017-share-links-on-a-path.md). ADR 0022 (the pages): [decisions/0022-share-link-pages.md](decisions/0022-share-link-pages.md).

```mermaid
sequenceDiagram
  participant O as Family member
  participant V as Anonymous visitor
  participant A as Cloudflare Access
  participant W as Worker
  participant D as D1
  participant K as Bucket

  O->>W: POST /api/shares with target and expiry
  W->>W: make a random 256-bit token, hash it with SHA-256
  W->>D: insert share link with token_hash only
  W-->>O: link /s/token, shown once
  V->>A: GET /s/token
  A->>W: passes through, bypass policy on /s/*
  W->>D: look up token_hash
  W->>W: reject if missing, revoked, expired or target in trash
  W-->>V: the page, with the cookie __Host-share_link-id
  V->>W: GET /s/assets/share.css and the font
  V->>W: GET /s/v/link-id/files/file-id with the cookie
  W->>D: recheck the link and that the file is inside the target
  W->>K: get object, with range if asked
  W-->>V: streamed download with attachment headers
```

- **Token.** 256 random bits from `crypto.getRandomValues`, base64url in the URL. D1 stores only the SHA-256 hash. Hashing a 32-byte token is cheap and does not break the "no file hashing in the Worker" rule. Because the token is random and long, a plain fast hash is enough; no salt is needed.
- **Checks on every request.** Revocation and expiry are checked in D1 on every share request, not only on the first visit. Revoking a link stops downloads in progress at the next request.
- **What is inside the target.** The Worker reads the folder path as the person who made the link and looks for the shared folder in it. The page shows the path only from that folder down.
- **Cookie.** `__Host-` cookies must be `Secure`, have no `Domain`, and use `Path=/` ([MDN Set-Cookie](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie)). So the share cookie is also sent to app paths; the app ignores it. Each link has its own, so two links work side by side. It keeps the token out of the addresses of folders and downloads.
- **Rate limits.** None. The token is too long to guess, and it is not officially stated that Workers Free includes the Rate Limiting binding (ADR 0022).
- **No JWT on `/s/*`.** Access Bypass turns off Access enforcement and does not log those requests ([Access policies](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/)). The Worker treats every `/s/*` request as anonymous and never reads an Access JWT there. All share assets are under `/s/`, because a visitor cannot load anything behind Access. They are part of the Worker script, not of the static assets.

## Connected PCs

ADR 0024: [decisions/0024-connected-pcs.md](decisions/0024-connected-pcs.md). Guide: [setup/pc.md](setup/pc.md).

```mermaid
sequenceDiagram
  participant P as cheaperdrive program
  participant B as Browser
  participant A as Cloudflare Access
  participant W as Worker
  participant D as D1

  P->>A: GET /api/me without a token
  A-->>P: 401 with the address of the sign-in server
  P->>A: register, with a callback on 127.0.0.1
  P->>B: open the sign-in page (PKCE, state)
  B->>A: the person signs in and allows the program
  A-->>P: code, through the callback
  P->>A: code and verifier
  A-->>P: access token (15 minutes) and refresh token
  P->>W: POST /api/devices with the PC's name
  W->>D: insert device with the key's SHA-256
  W-->>P: the PC and its key, once
  P->>P: refresh token and key into the system's secret store
```

- **The key only takes rights away.** A request with it is refused once the PC is disconnected. A request without it is the person's, like one from the browser. So a copied refresh token stays useful to a thief until the owner ends it in Cloudflare, and the PCs page says so.
- **Last seen** is written at most every 15 minutes per PC.
- **Code.** `crates/client` has the sign-in, the store and the requests; `crates/cli` has the commands; the Worker's side is `apps/worker/src/devices.ts`.

## CLI backup

Not built yet.

ADR 0010 (backup CLI): [decisions/0010-rust-backup-cli.md](decisions/0010-rust-backup-cli.md).

```mermaid
sequenceDiagram
  participant C as Rust CLI
  participant A as Cloudflare Access
  participant W as Worker
  participant D as D1
  participant K as Bucket

  C->>C: scan local folders, reuse cached hash if size and mtime match
  C->>C: BLAKE3 for new or changed files
  C->>A: requests carry the person's access token
  A->>W: forwards with the person's JWT
  W->>D: find the PC by its key
  C->>W: POST /api/backup/runs
  W->>D: insert backup run for the device
  loop batches of paths with hashes
    C->>W: POST /api/backup/check
    W->>D: compare with current versions in the device target folder
    W-->>C: paths that need upload
  end
  opt not dry run
    loop each file to send
      C->>W: upload session, parts, complete
      W->>K: multipart upload
      W->>D: file and version rows
    end
    C->>W: PATCH /api/backup/runs/id with counts and status
    W->>D: update backup run, log event
  end
```

- **Dry run.** `--dry-run` uploads nothing and writes nothing on the server: no backup run, no session, no event. Whether it may still call the read-only check endpoint is an open point below.
- **Skip unchanged.** The CLI keeps a local state file (path, size, mtime, hash), so it re-hashes only files that changed. The server compares each path's hash with the current version at that path. Batches use one JSON parameter read with `json_each`, because D1 allows at most 100 bound parameters per query ([D1 limits](https://developers.cloudflare.com/d1/platform/limits/)).
- **Resume.** The CLI saves each open upload session id locally. After a crash it asks the server which parts are stored and sends the rest. It continues the same backup run if it is still `running`.
- **Scope.** The PC acts with all the rights of its person ([Connected PCs](#connected-pcs)). Backup itself only adds files and new versions in its target folder. Files that vanish locally are not deleted on the server (one-way backup).
- **Dashboard.** The dashboard shows the last finished run per device from `backup_runs`.

## Rename, move and trash

ADR: 0023 (rename, move and trash) [decisions/0023-rename-move-and-trash.md](decisions/0023-rename-move-and-trash.md).

- **Rename.** `PATCH /api/files/{id}` and `PATCH /api/folders/{id}`. A name that is taken gets 409 `name_conflict`.
- **Lists of items.** `POST /api/items/move`, `/trash`, `/restore` and `/delete` take up to 100 files and folders and answer for each one. Each request reads and writes all its items in a fixed number of queries, because Workers Free allows 50 per request.
- **In the trash** is what has a `trashed_at` itself or lies under a folder that has one. Trashing a folder writes one row. A query over files or folders must therefore look at the folders above, as `folderAccess` in `tree.ts` does.
- **Deleting for good** sets `trashed_at` to 0. The purge then removes the rows and queues the bucket's objects (see [Scheduled jobs](#scheduled-jobs)).
- **The app** refreshes every folder, the trash and the share links after a change, because one item can show in all of them.

## Scheduled jobs

ADRs: 0006 (object keys and manifest), 0008 (versions and trash), 0023 (rename, move and trash).

```mermaid
flowchart TB
  H["Hourly Cron Trigger"]
  DY["Daily Cron Trigger"]
  E["Expire upload sessions and abort multipart uploads"]
  P["Trash purge: items trashed more than trash_days ago, or deleted by hand"]
  R["Version retention: drop versions outside the policy"]
  Q["Drain object_deletions: delete objects in the bucket"]
  MW["Manifest writer"]
  RC["Weekly: recompute bytes_used and report drift"]
  D[("D1")]
  K[("Bucket")]
  M["manifest.json"]

  H --> E
  H --> P
  H --> Q
  DY --> R
  DY --> MW
  DY --> RC
  E --> D
  E --> K
  P -->|"one batch: rows out, keys into outbox, bytes_used down"| D
  R -->|"same pattern as purge"| D
  Q -->|"read outbox"| D
  Q -->|"delete keys"| K
  MW -->|"read tree and current versions"| D
  MW -->|"put"| M
  M --- K
  RC --> D
```

- **Small, resumable steps.** On Workers Free a Cron Trigger also gets 10 ms of CPU, 50 subrequests and 50 D1 queries per invocation ([Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [D1 limits](https://developers.cloudflare.com/d1/platform/limits/)). Each job handles a bounded batch and picks up the rest on the next run. A `db.batch()` counts as one query. Whether R2 binding calls count as subrequests is to verify in the scheduled-jobs slice.
- **Outbox for deletes.** Purge and retention delete D1 rows and queue the object keys in `object_deletions` in one D1 batch. A batch is one transaction ([D1 Database API](https://developers.cloudflare.com/d1/worker-api/d1-database/)). A later step deletes the objects and then the outbox rows. A crash leaves a key to retry, never a row pointing at a deleted object.
- **Trash purge.** At most 100 files per run, then folders that are empty. Each deleting statement checks again, inside the transaction, that the file is still due, so a restore a moment earlier wins. The purge also runs right after somebody deletes for good or empties the trash.
- **Retention.** Defaults: keep the last 10 versions or 30 days, trash for 30 days. The exact rule ("or" meaning a version survives if either limit keeps it) is in ADR 0008.
- **Manifest.** The daily job writes `manifest.json` (tree, names, current version keys) through the storage adapter. The CLI export command rebuilds the tree from the bucket and this file.
- **Timing.** Cron Triggers run in UTC. A new or changed schedule can take up to 15 minutes to propagate, and runs can be missed meanwhile ([Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)). Every job is idempotent, so a missed or repeated run is harmless.

## Moving files between buckets

ADR: 0021 (storage locations and the move job) [decisions/0021-storage-locations-and-move-job.md](decisions/0021-storage-locations-and-move-job.md). The owner's guide is [setup/storage.md](setup/storage.md).

```mermaid
flowchart TD
  O["Owner saves another bucket"] --> P["Probe: write, read, delete; refuse a bucket already in use"]
  P --> A["New bucket is active: new uploads go there"]
  A --> T["Every minute: take the lease"]
  T --> L{"Versions in another storage?"}
  L -->|"yes, up to 20"| C["Copy to the active bucket, in parts above 64 MiB"]
  C --> V["Compare the size in the new bucket"]
  V --> S["One batch: version names the new bucket, old object queued as moved"]
  L -->|"no, and 7 days since the last copy"| D["Find each file in its new bucket, then delete its old copy, 40 at a time"]
  D --> R["Forget the settings of storages nothing uses"]
```

- **Reads and writes** go to the storage a version or upload session names, so nothing waits for a move.
- **Settings are owner-only.** `GET` and `PUT /api/settings/storage` and `POST /api/settings/storage/test`. Keys are encrypted with `MASTER_KEY` (ADR 0009) and never returned.

## Open points

1. **Moving the previous version's object.** Resolved: nothing moves. The R2 binding has no copy ([R2 Workers API](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/)), so a file's first upload goes to `files/<id>` and every later version goes straight to `versions/<id>/<versionId>` (ADR 0006).
2. **Manifest size versus CPU.** Serialising a tree of 100,000 entries in one invocation may not fit in 10 ms of CPU on Workers Free. Options: write the manifest in pages (one file per top folder, or NDJSON parts), or require Workers Paid for big trees. To measure in the manifest slice.
3. **Dry-run and the server.** "Sends nothing" could mean "uploads nothing" (the CLI may call the read-only check endpoint, more accurate) or "no network at all" (uses only the local state file). This page assumes the first.
4. **Rate Limiting binding on Workers Free.** Resolved: not used (ADR 0022).
5. **Access JWT on `/s/*`.** Unverified whether Access adds a JWT on bypassed paths. The design does not depend on it.
6. **`run_worker_first` on `/api/*` and `/s/*`.** Decided (see Components), and `apps/e2e/tests/shares.spec.ts` opens a share link and downloads from it.
