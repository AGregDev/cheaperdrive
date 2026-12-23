# cheaperdrive: product brief

cheaperdrive is an open-source (MIT), self-hosted Google Drive alternative that a family deploys to its own Cloudflare account, with files kept in its own bucket.

Your files, your bucket, no lock-in, no scanning.

<!-- impeccable:product-schema 1 -->

## Platform

web

## 1. Problem

- **Lock-in.** Leaving Google Drive means a slow export and rebuilding folders elsewhere.
- **Scanning.** Consumer clouds apply their own content scanning and policies. Families want photos and documents in storage they control.
- **Tier jumps.** Google One sells fixed plans. A family that outgrows a plan pays for the whole next tier, even if it needs only a few more GB.
- **Seat limits.** A Google One plan can be shared with at most 5 other people. A bigger family, or one that includes grandparents and cousins, needs a second plan.
- **Self-hosting is hard.** Most alternatives need a server, TLS, updates and backups. Few parents have time for that.

cheaperdrive runs on Cloudflare, so there is no server to patch. The family pays the bucket bill directly and keeps the bucket if it leaves.

## 2. Users

| User                  | Who                                   | Needs                                                       |
| --------------------- | ------------------------------------- | ----------------------------------------------------------- |
| Owner                 | A parent; the first user              | Deploys, pays the bucket bill, admin                        |
| Family members        | Non-technical; use phones and laptops | Upload, find, preview and share; no setup beyond signing in |
| Share-link recipients | Anonymous; no account                 | Open or download one shared file or folder from a link      |

Family members are adults at ease with everyday apps such as mail, photos and messaging, but not technical. Most of them use cheaperdrive on a phone; the owner also uses a laptop for setup.

## 3. Principles

1. **Your bucket is the source of truth.** Every file lives at a plain key in your bucket. The bucket plus its `manifest.json` is enough to rebuild the folder tree.
2. **Honest about cost and privacy.** No end-to-end encryption, now or later. Your storage provider and Cloudflare can read your files.
3. **Boring and reliable over clever.** Proven parts: one Worker, D1, one storage interface. Versioned migrations. No data-loss bugs ship.
4. **Small Worker CPU work, streaming only.** The Worker never buffers whole files. Hashing happens on the client. Downloads stream with range support.
5. **Accessible and keyboard-friendly.** WCAG 2.2 AA. Every action works with a keyboard and a screen reader.
6. **Secure by default.** Every request carries a validated Cloudflare Access JWT. Secrets are write-only. User-uploaded content never runs in the app's origin.

## 4. Scope (v1)

- **Files:** upload in parts with resume, drag-and-drop and folders; browse; download; rename; move; delete.
- **Safety nets:** trash with restore (30 days); version history with restore (last 10 versions or 30 days by default, configurable).
- **Preview:** images, video, PDF, text.
- **Search:** filenames only (D1 FTS5).
- **Sharing:** revocable share links with expiry.
- **Family:** an account per allowed email, home folders, shared folders, optional per-user quotas.
- **Settings:** storage backend (R2 or S3-compatible) with presets (B2 first) and a "test connection" check; S3 credentials; retention policy.
- **PWA:** installable and responsive; upload from the share sheet and camera.
- **PC app (Rust):** shares files and folders that stay on the PC and uploads them only when someone opens them; one-way backup of local folders with BLAKE3 skip of unchanged files, resume and dry-run; export command.
- **Drive in Windows Explorer:** browse the family's files and open them on demand. Read-only at first.
- **Google Drive import:** a one-time copy of a Google Drive export into cheaperdrive.
- **Dashboard:** storage per user, recent activity, last CLI backup time per device, clear error states.

### Order of work

Decided by the maintainer on 2026-12-23. Each step gets its own plan and decision records before it is built. Decision records from before this date use the earlier slice numbers.

| Step | What                                                                  | Earlier slice |
| ---- | --------------------------------------------------------------------- | ------------- |
| 1    | Share links (done)                                                    | 6             |
| 2    | File basics: rename, move, trash with restore, emptying after 30 days | part of 4     |
| 3    | PC app: files on this PC, uploaded on demand; one-way backup          | 8, extended   |
| 4    | Drive in Windows Explorer, read-only first                            | new           |
| 5    | Google Drive import                                                   | new           |
| 6    | Version history                                                       | rest of 4     |
| 7    | Previews                                                              | 5             |
| 8    | Folder members                                                        | 7             |
| 9    | Manifest and dashboard                                                | 9             |

What we know about steps 3 to 5, checked on 2026-12-23:

- **Files on a PC.** The PC sends only a file's name and size. The bytes go to the bucket when someone first opens the file, and that copy is temporary. The PC must be on for that first open, and the app must say that such a file is not backed up. The PC can keep one outgoing connection to a Durable Object, which Workers Free includes, with 100,000 requests and 13,000 GB-s a day; a hibernating connection uses no duration ([pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)).
- **Explorer.** The Windows Cloud Files API shows placeholder files, downloads them on open, and lists the drive in Explorer's navigation pane. It needs an NTFS volume, and Microsoft describes it for packaged apps ([guide](https://learn.microsoft.com/en-us/windows/win32/cfapi/build-a-cloud-file-sync-engine)). Editing files there would be two-way sync, which stays a non-goal.
- **Google import.** The API scope that reads a whole Drive is restricted and needs Google's app verification ([scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)). A family's own unverified app gets a refresh token that ends after 7 days ([OAuth](https://developers.google.com/identity/protocols/oauth2)). So the plan starts from an export the person downloads from Google, which the PC app then uploads. What such an export holds is still to check.

### Non-goals (v1)

End-to-end encryption. WebDAV (serving or mounting). Two-way sync. Native mobile apps. Camera-roll auto-backup. Content (full-text) search. Cloud-to-cloud backup. Multi-tenant hosting. Hetzner Storage Box as a backend.

## 5. User flows

Steps marked **[CF]** are manual in the Cloudflare dashboard.

**Deploy**

1. Owner clicks "Deploy to Cloudflare" in the README.
2. Cloudflare copies the repo into the owner's GitHub account and creates the Worker, D1 database and R2 bucket with their bindings.
3. In the same form, the owner pastes a generated encryption master key; Cloudflare stores it as a Worker secret.
4. D1 migrations run as part of the deploy. Later upgrades follow [Update your copy](docs/setup/update.md): the owner merges upstream changes into their copy and pushes, and Cloudflare redeploys.

**Cloudflare Access setup**

1. **[CF]** Add One-time PIN as a login method, so family members without a Cloudflare account can sign in with an email code.
2. **[CF]** Create an Access application for the Worker hostname.
3. **[CF]** Add an allow policy with only the owner's email. Add family emails after the owner has signed in once (see First login).
4. **[CF]** Add a bypass policy for `/s/*` so share links reach the Worker.
5. **[CF]** Turn on Managed OAuth for the application, so PCs can sign in.
6. **[CF]** Copy the Access team domain and the application's audience (`aud`) tag into the Worker's settings, so the Worker can validate tokens.

**First login**

1. A family member opens the app; Access asks them to sign in.
2. The Worker validates `Cf-Access-Jwt-Assertion`: signature against the team JWKS, `aud`, `iss` and expiry. It never trusts the email header alone.
3. On first valid login, the Worker creates the user record and a home folder. The very first user becomes the owner, exactly once ([ADR 0016](docs/decisions/README.md)). That is why the allow policy holds only the owner's email until then.

**First upload**

1. The user drops files or folders, or shares from the phone's share sheet.
2. The browser hashes each file with BLAKE3 and starts an upload session.
3. The browser sends parts through the Worker, under the 100 MB request body limit. R2 parts are equal in size except the last, at least 5 MiB, at most 10,000 parts.
4. If the connection drops, the browser asks for the parts already stored and sends only the rest.
5. The Worker completes the multipart upload and writes the file record in D1.

**First CLI backup**

1. A person installs the program on their PC and connects it with their browser sign-in.
2. `--dry-run` lists what would upload and sends nothing.
3. The real run hashes files with BLAKE3 and skips unchanged ones.
4. An interrupted run resumes where it stopped. The dashboard shows the last backup time for the device.

## 6. Threat model in plain words

**What we protect:** files, metadata (names, folder tree, activity), S3 credentials, and share links.

| Attacker                                | Defense                                                                                                                                                                                                                                       |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stranger on the internet                | Access blocks everyone not on the allow-list. The Worker validates the Access JWT on every request, so requests that skip Access (for example through the `workers.dev` URL) are rejected. CSRF protection on state-changing routes.          |
| Someone with a leaked share link        | The Worker checks each token. Links can expire and can be revoked at any time. A link opens only the shared file or folder, and its secret is too long to guess. A share cookie works only under `/s/`.                                       |
| Curious family member                   | Home folders are private by default. Every request checks folder permissions server-side.                                                                                                                                                     |
| Stolen laptop with a connected PC       | The person disconnects the PC, and the owner ends that person's sign-in in Cloudflare. Until then, the PC has the person's full access.                                                                                                       |
| Leaked D1 export                        | S3 credentials are encrypted with a master key that is not in D1. The export still exposes file names and the folder tree.                                                                                                                    |
| Malicious file previewed in the browser | Uploaded HTML or SVG could run scripts (XSS). Previews never run in the app's origin: risky types are served with `Content-Disposition: attachment`, or from a sandboxed origin with a strict CSP. The exact mechanism is decided in Phase 3. |

**What we do NOT protect against:**

- **The storage provider and Cloudflare can read your files.** Files are stored as-is. There is no end-to-end encryption.
- **Anyone who controls the Cloudflare account** controls everything: Worker, secrets, D1 and bucket. Owners should use a strong password and two-factor sign-in.
- **The owner can read every family member's files.** Home folders are private in the app, but the owner controls the bucket and the database. Families should know this before they move in.
- **The master key sits next to the data.** It is a Worker secret in the same account. Encrypting S3 credentials only helps if D1 leaks alone, for example a leaked D1 export.
- **Single cloud copy.** v1 keeps one copy in one bucket. A deleted bucket or a provider failure loses data. Use rclone or restic for a second copy.

## 7. Data model

Conceptual only. The D1 schema is decided in Phase 3 with an ADR.

- **User:** email (from Access), role (owner or member), home folder, optional quota, bytes used.
- **Folder:** name, parent folder (a tree), owner, shared flag and members.
- **File:** name, folder, size, MIME type, BLAKE3 hash, current version, trashed-at time. Stored at `files/<id>`.
- **Version:** file, size, hash, created-at, created-by. Stored at `versions/<id>/<versionId>`.
- **Upload session:** target folder, file name, size, backend upload ID, part size, status. Has many **parts** (number, size, ETag).
- **Share link:** file or folder, token hash, created-by, expires-at, revoked-at.
- **Storage settings:** backend (R2 or S3), endpoint, bucket, region, encrypted credentials. Credentials are write-only.
- **Device:** name, owner, hash of its key, last seen. Has many **backup runs** (start, end, files sent, files skipped, status).
- **Activity event:** actor, action, target, time.
- **Retention settings:** versions to keep (N), days to keep (D), trash days.

A folder holds folders and files; a file has many versions; a share link points at one file or folder. A scheduled job writes `manifest.json` (tree, names, current versions) into the bucket.

## 8. Cost

Prices checked 2026-12-02. USD per month. Assumes 10% of stored data is downloaded each month.

| Stored | Google One (plan)     | R2 Standard | Backblaze B2 |
| ------ | --------------------- | ----------- | ------------ |
| 100 GB | $1.99 (100 GB)        | $1.35       | $0.63        |
| 500 GB | $9.99 (2 TB)          | $7.35       | $3.41        |
| 1 TB   | $9.99 (2 TB)          | $14.85      | $6.88        |
| 2 TB   | $9.99 (2 TB)          | $29.85      | $13.83       |
| 5 TB   | $19.99 (5 TB, AI Pro) | $74.85      | $34.68       |

Behind the numbers: R2 costs $0.015/GB-month with 10 GB free and no egress fees. B2 costs $6.95/TB-month with the first 10 GB free, free egress up to 3x stored data, and free Class A, B and C API calls. Google One plans can be shared with family members too. Google also sells 200 GB and 400 GB plans in some places; their US prices could not be confirmed.

There is no per-person price and no seat limit in cheaperdrive itself: every account shares the one bucket bill. Sign-in goes through Cloudflare Access, which is free for up to 50 users; more people need a paid Zero Trust plan at $7 per seat per month (checked 2026-12-03).

The table covers storage only. Workers Free allows 100,000 requests/day and 10 ms CPU per request. Workers Paid has a $5/month minimum. D1 free tier allows 5 million reads/day, 100,000 writes/day and 5 GB total.

**Honest summary:** cheaperdrive is not always cheaper than Google One. B2 is cheaper up to about 1.4 TB and between about 2.0 and 2.9 TB. Google One is cheaper at 1.5 to 2 TB and at 3 to 5 TB. R2 is the easiest start and is cheaper than Google One up to about 650 GB.

## 9. Success metrics

| Metric                                                        | Target                               |
| ------------------------------------------------------------- | ------------------------------------ |
| Time from Deploy button to first upload                       | Under 15 minutes, following the docs |
| Restore drill from bucket plus `manifest.json` (export CLI)   | Succeeds on every release            |
| Data-loss bugs                                                | Zero                                 |
| axe violations on every page                                  | 0                                    |
| Upload resume success rate after a dropped connection         | 99% or higher in tests               |
| Total monthly bill for a 500 GB family on B2 and Workers Free | $3.50 or less                        |

## 10. Open questions

1. **Switching backends after data exists.** Resolved: a job in the Worker moves the files (ADR 0021).
2. **Hetzner Storage Box after v1.** Cheap, but a WebDAV server without multipart upload, and it changes the key layout.
3. **B2 egress to Cloudflare.** Does Worker-to-B2 traffic count as free egress to Cloudflare under Backblaze's terms? Backblaze lists Cloudflare as a free-egress partner but does not name Workers. The 3x free allowance covers normal use anyway.
4. **Workers Free vs Paid.** Is 10 ms CPU per request enough? S3 signing must not hash part bodies in the Worker (for example, use `UNSIGNED-PAYLOAD`). If Paid is needed, the cost section must add $5/month.
5. **Google One prices change often.** Plan names and prices need a re-check date in the README and in this brief.

Resolved in Phase 3 (see the [ADR index](docs/decisions/README.md)): the first valid login becomes the owner (ADR 0016); share links live on `/s/*` of the same hostname (ADR 0017); previews stay on the same origin with safe renderers (ADR 0018).

## Brand Commitments

- **Name:** `cheaperdrive`, one word, always lower case, also at the start of a sentence.
- **Tagline:** "Your files, your bucket, no lock-in, no scanning."
- **Honesty:** never call cheaperdrive end-to-end encrypted or private from the storage provider, and never claim it is always cheaper than Google One.
- **Voice:** plain words and short sentences, as in the setup guides. No hype.
- **No visual identity yet.** There is no logo, colour palette or typeface to keep; the maintainer chose to start fresh on 2026-12-08.

## Evidence on Hand

- Real content: this brief, the cost table in section 8 (with its check date), the setup guides in `docs/setup/`.
- No logo, illustration, photography, screenshots, testimonials or usage numbers exist. Demonstration files in mockups must be labelled as examples, and no design may invent customers, reviews or figures.
