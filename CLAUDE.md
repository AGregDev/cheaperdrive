# cheaperdrive

A self-hosted, open-source (MIT) Google Drive alternative for families. Each
person deploys their own copy to their own Cloudflare account with the Deploy
to Cloudflare button. The pitch is: your files, your bucket, no lock-in, no
scanning.

Never describe cheaperdrive as end-to-end encrypted or as private from the
storage provider, and never claim it is always cheaper than Google One. See
[PRODUCT.md](PRODUCT.md) for the brief and threat model.

This file is for changing cheaperdrive's code. If you are helping a family
owner deploy, set up or update their own copy, read [AGENTS.md](AGENTS.md)
instead and follow the guides in [docs/setup](docs/setup/README.md).

## Repo map

| Path                      | What it is                                                                                                                |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `apps/worker/`            | Cloudflare Worker (Hono): API under `/api/*`, share links under `/s/*`, cron jobs                                         |
| `apps/worker/migrations/` | D1 migrations, forward-only (ADR 0019)                                                                                    |
| `apps/web/`               | React + Vite PWA, served as static assets by the same Worker                                                              |
| `crates/hash/`            | `cheaperdrive-hash`: BLAKE3 hashing library, also built for `wasm32-unknown-unknown`                                      |
| `crates/hash-wasm/`       | `cheaperdrive-hash-wasm`: wasm-bindgen wrapper; `just wasm` writes it to `apps/web/src/hash/generated/`                   |
| `crates/client/`          | `cheaperdrive-client`: a connected PC's sign-in, secret store and requests (ADR 0024)                                     |
| `crates/cli/`             | `cheaperdrive` CLI binary: connects a PC; later one-way backup and export                                                 |
| `packages/api/`           | `@cheaperdrive/api`: zod schemas for the HTTP API, shared by the Worker (OpenAPI) and the web app                         |
| `docs/architecture.md`    | Components and flows, as Mermaid diagrams                                                                                 |
| `DESIGN.md`               | The web app's design system as built: tokens, components and named rules (sidecar `.impeccable/design.json`)              |
| `docs/setup/`             | Owner guides (Access setup, updating a copy) and `use.md` for every family member; `README.md` gives the order and checks |
| `AGENTS.md`, `llms.txt`   | For AI assistants helping a family owner; keep them in step with `docs/setup/` and the README                             |
| `docs/decisions/`         | ADRs (`NNNN-title.md`) and `log.md`, the one-line log of small decisions                                                  |
| `wrangler.jsonc`          | Worker config. It sits at the root so the Deploy button builds web and Worker together                                    |
| `compose.yaml`            | Garage, the local S3 emulator for tests (Docker, local only)                                                              |
| `mise.toml`, `justfile`   | Pinned tools (Node, pnpm, just) and the task runner. Rust is pinned by `rust-toolchain.toml` instead                      |
| `scripts/doctor.ps1`      | Checks the machine and prints the exact fix for anything missing                                                          |
| `.dev.vars.example`       | Names of the Worker secrets. Copy it to `.dev.vars` (gitignored) for local dev                                            |

## Commands

Run everything through `just` from the repo root. Recipes run in PowerShell 7
on Windows and bash on Linux. `just doctor` and `just setup` also need
PowerShell 7 (`pwsh`) on Linux.

First time on a machine: install mise, run `mise install` (this brings `just`),
then `just setup`.

| Command                 | What it does                                                                                        |
| ----------------------- | --------------------------------------------------------------------------------------------------- |
| `just doctor`           | Check tools (MSVC Build Tools, mise, Rust, Node, just, wasm-bindgen, Docker, gh)                    |
| `just setup`            | Install pinned tools, dependencies, the Playwright browser and the git hooks                        |
| `just dev`              | Start the S3 emulator, Vite on :5173 and the Worker on :8787 (Vite proxies `/api/` and `/s/`)       |
| `just fmt`              | Format TypeScript, Markdown, JSON, YAML and Rust                                                    |
| `just lint`             | ESLint and Clippy, warnings are errors                                                              |
| `just typecheck`        | `tsc` in every package                                                                              |
| `just test`             | `test-unit`, then `test-integration`                                                                |
| `just test-unit`        | Vitest, nextest (unit and property tests) and Rust doctests; no Docker                              |
| `just test-integration` | Start the S3 emulator, run the Garage tests in workerd, stop it again                               |
| `just e2e`              | Playwright and axe (WCAG 2.2 AA) against a local build on :8788                                     |
| `just coverage`         | Vitest and llvm-cov coverage; lcov files in `apps/*/coverage/` and `target/lcov.info`               |
| `just bench`            | Criterion hashing benchmarks (`just bench-quick` for a short run)                                   |
| `just audit`            | `pnpm audit` and `cargo deny check`                                                                 |
| `just build`            | Build web, Worker and Rust, and check the hash crate for `wasm32`                                   |
| `just wasm`             | Rebuild the BLAKE3 WebAssembly module into `apps/web/src/hash/generated/` (committed; CI checks it) |
| `just fix`              | Apply formatter and auto-fixable lint changes                                                       |
| `just ci`               | Everything CI runs on Linux: format check, lint, typecheck, test, e2e, build                        |
| `just ci-no-docker`     | Same without the Docker tests; CI runs it on Windows                                                |

On Windows, run `mise install` (or `just setup`) in your own terminal, not
from inside the Claude desktop app. The app is MSIX-packaged, so tools it
installs land in its private, virtualized `AppData`, which PowerShell and
`just` cannot see. An agent inside the app that must install tools sets
`MISE_DATA_DIR` to a folder outside `AppData\Local` first.

Narrower commands while iterating:

- `pnpm --filter @cheaperdrive/worker test` or `pnpm --filter @cheaperdrive/web test`
- `cargo nextest run -p cheaperdrive-hash` or `cargo nextest run -p cheaperdrive`
- `cargo check -p cheaperdrive-hash --target wasm32-unknown-unknown`
- `pnpm exec wrangler types` after changing `wrangler.jsonc` bindings (writes `apps/worker/worker-configuration.d.ts`)

## Engineering standards

- **I/O streams.** Never buffer a whole file in the Worker or CLI. Uploads go
  in parts through the Worker (100 MB body limit). Downloads stream with
  Range. No presigned URLs. Hashing (BLAKE3) happens on the client.
- **TypeScript.** Strict mode. No type assertions (`as`): ESLint forbids them.
  Parse every unknown value (request bodies, env, D1 rows, JSON) with zod and
  use `z.infer` for the type. Typed errors. OpenAPI comes from the Hono route
  schemas.
- **Rust.** `thiserror` in libraries, `anyhow` only in the CLI binary,
  `tracing` for logs. No `unwrap` or `expect` outside tests. Clippy runs with
  `-D warnings`.
- **D1.** Migrations are forward-only: never edit a migration that has been
  applied, add a new one. A D1 `batch` is the transaction; there is no
  `BEGIN`. Pre-check foreign keys in the Worker, because a deferred FK failure
  only returns an opaque `internal error`.
- **Docs.** Document every public function and type. Log each small decision
  in `docs/decisions/log.md` (date, decision, reason). Write an ADR only for a
  major decision.
- **Tests.** Unit and integration tests for every change, e2e for critical
  flows. Integration tests use local D1/R2 (Miniflare) and the Garage
  emulator. Tests never touch a real bucket.
- **Web UI.** Components live in `apps/web/src/ui/`, built on
  `react-aria-components` and styled only with the tokens in
  `apps/web/src/design/tokens.css`. For React Aria's API, read the installed
  version's types (`node_modules/react-aria-components/dist/types/src/*.d.ts`)
  and the existing components: online docs and Context7 describe the newest
  release, whose APIs differ (for example `Checkbox` and `Link` props).
  happy-dom does not reproduce React Aria's focus moves (into a menu or dialog
  when it opens), so unit tests check roles, names and state, and Playwright
  e2e tests check focus and keyboard flows.
- **Git.** Conventional Commits, one logical change per commit, one branch per
  phase or slice. Before each commit lefthook runs Prettier and ESLint on the
  staged files and `cargo fmt --check` when Rust files are staged; commitlint
  checks the message (CI checks it again on pull requests). `pnpm` and `cargo` must
  be on PATH when you commit. Agents in the desktop app commit with
  `mise exec -- git commit`.

## Security rules

- Never print, log, commit or echo keys, tokens or secrets, including in test
  output and error messages.
- Secrets live in `.dev.vars` or `.env.local`, which are gitignored. Only the
  example files (`.dev.vars.example`, `.env.example`) are committed.
- The repository is public. Before every push, check that no secrets, `.env*`
  or `.dev.vars` files are staged: `git diff --cached --name-only`.
- The Worker validates the `Cf-Access-Jwt-Assertion` JWT on every `/api/*`
  request except `GET /api/health` (ADR 0003). Static assets (the app shell)
  never reach the Worker; Access guards them at the edge. `/s/*` never runs
  the Access check: share links have their own checks (ADR 0017).
- `DEV_ACCESS_EMAIL` signs you in for local development only. The Worker
  honours it only on `localhost`, `127.0.0.1` or `[::1]`. Never put it in
  `wrangler.jsonc` or `.dev.vars.example`.
- S3 credentials are stored encrypted in D1 with the `MASTER_KEY` secret and
  are write-only through the API (ADR 0009).

## Ask the maintainer before

- Choices that are hard to reverse: schemas, storage format, auth, public API
  shape, new runtime dependencies of note.
- Starting a phase or feature slice: present the plan first.
- Merging a branch, pushing, creating a pull request or a repository.
- Anything that touches a real Cloudflare account: `wrangler deploy`, any
  `--remote` command, secrets, creating or deleting D1 databases or buckets.
- Installing software on the machine. Give the exact command instead.

Pick conventional defaults for everything else and log them in
`docs/decisions/log.md`.

## Definition of done

A phase or slice is done only when:

1. `just ci` passes locally (format check, lint, typecheck, tests, build) and
   the output has been shown. No skipped or failing checks.
2. New behaviour has tests, and every new public item is documented.
3. Decisions are logged, and ADRs and `docs/architecture.md` are up to date.
4. Each slice has had a security review.
5. Commits are small Conventional Commits on the phase or slice branch, and
   no secrets are staged.

## Claude Code setup

`.claude/settings.json` allows the read-only and project commands, asks before
pushes, deploys and `--remote` commands, and blocks reading secret files. A
PostToolUse hook (`.claude/hooks/format-file.js`) formats each file Claude
edits: Prettier for web files, rustfmt for Rust.
