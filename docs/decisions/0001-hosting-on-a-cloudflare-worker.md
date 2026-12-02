# 0001. Hosting on a Cloudflare Worker with D1 and R2

- Status: Accepted
- Date: 2026-12-02

## Context

Families should not run a server. The product brief asks for one Worker, D1 and one storage interface, a "Deploy to Cloudflare" button, and small CPU work with streaming only. The browser and the backup CLI must hash files the same way, so a file uploaded from either one is recognised as unchanged by the other.

## Options considered

**A. TypeScript Worker (Hono API) + D1 + R2 binding, frontend served as static assets from the same Worker. Rust for the CLI and the shared BLAKE3 crate, compiled to WebAssembly for the browser.**

- Pro: one deployable unit on one hostname. The app and the API share an origin, so there is no CORS and one Access application covers both.
- Pro: the [Deploy button](https://developers.cloudflare.com/workers/platform/deploy-buttons/) clones the repo into the owner's GitHub or GitLab account and provisions D1 and R2 from the Wrangler config.
- Pro: TypeScript has the best ecosystem on Workers (Hono, Zod, OpenAPI tooling).
- Con: two languages (TypeScript and Rust) and two toolchains.

**B. Everything in Rust (`workers-rs`), including the Worker.**

- Pro: one language for server, CLI and hashing.
- Con: the frontend is still TypeScript, so this does not remove a language. Smaller ecosystem for HTTP routing, validation and OpenAPI on Workers.

**C. A small VPS with Node and SQLite.**

- Pro: no Worker CPU limits.
- Con: a server to patch, back up and secure with TLS. This is the exact burden the brief wants to remove.

## Decision

Option A. The Worker is written in TypeScript with Hono. D1 holds metadata. R2 is reached through its Worker binding. The React app is served from the Worker's [static assets](https://developers.cloudflare.com/workers/static-assets/). The CLI and the BLAKE3 hashing crate are Rust. The same crate is compiled to WebAssembly for the browser, so both clients produce identical hashes.

## Consequences

Good:

- No server to maintain. Cloudflare runs the code, the database and (by default) the bucket.
- Static assets are matched before the Worker runs. `run_worker_first` can take route patterns such as `/api/*`, and `not_found_handling = "single-page-application"` serves `index.html` for client routes ([static assets](https://developers.cloudflare.com/workers/static-assets/)).
- One hashing implementation. The [`blake3` crate](https://docs.rs/crate/blake3/latest) lists a WebAssembly implementation among its optimised backends.

Bad, costs and risks:

- [Workers Free limits](https://developers.cloudflare.com/workers/platform/limits/): 10 ms CPU per request, 100,000 requests per day, 50 subrequests per invocation. The request body limit depends on the zone's plan: 100 MB on Free and Pro. Uploads must go in parts below that size, and the Worker must never hash or buffer whole parts.
- [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) on Free: 500 MB per database and 50 queries per Worker invocation. Paid raises these to 10 GB and 1,000. A large family tree with activity events may approach 500 MB over years.
- The Deploy button does not run D1 migrations by itself. They run only if the `deploy` script in `package.json` includes them ([Deploy buttons](https://developers.cloudflare.com/workers/platform/deploy-buttons/)).
- Contributors need Node and Rust. See [0015](0015-dev-environment.md).
- WebAssembly hashing speed and bundle size in mobile browsers are to verify in the upload slice.
- If Workers Free is not enough, Workers Paid costs at least $5 per month. This stays PRODUCT.md open question 4.

## Open points

- PRODUCT.md open question 4 (Workers Free vs Paid) is still open. It should be answered with measurements from the first slices, not guessed here.
