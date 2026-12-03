# Contributing to cheaperdrive

Thanks for helping. This page explains how to set up the project, how we work, and what a finished change looks like.

## What the project is

cheaperdrive is a self-hosted Google Drive alternative for families. Each family deploys its own copy to its own Cloudflare account, and the files live in its own bucket. Read the [README](README.md) for the user view and [PRODUCT.md](PRODUCT.md) for the brief, the scope and the threat model.

What it is not:

- Not end-to-end encrypted. The storage provider and the family owner can read the files.
- Not a backup on its own. It keeps one copy in one bucket.
- Not always cheaper than Google One.
- Not a hosted service. There is no central server.

Please do not describe it as any of these in code, docs or pull requests.

## Start with an issue for big changes

Open an issue before you start a large change: a new feature, a new dependency of note, a change to the database schema, the storage format, auth or the public API. We agree on the plan there first. Small fixes can go straight to a pull request.

## Set up your machine

You need Git, [mise](https://mise.jdx.dev), [rustup](https://rustup.rs), PowerShell 7 (`pwsh`) and Docker (for the local S3 emulator). On Windows you also need the MSVC Build Tools for Rust.

### Windows 11

1. Install the tools with `winget` in your own terminal:

   ```powershell
   winget install --id jdx.mise --exact
   winget install --id Rustlang.Rustup --exact
   winget install --id Microsoft.PowerShell --exact
   winget install --id Git.Git --exact
   winget install --id Docker.DockerDesktop --exact
   winget install --id Microsoft.VisualStudio.BuildTools --exact --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
   ```

   Start Docker Desktop once and accept its license.

2. Make sure rustup uses the MSVC host: `rustup set default-host x86_64-pc-windows-msvc`.
3. Add mise to your PowerShell profile once, then open a new terminal:

   ```powershell
   Add-Content $PROFILE '(&mise activate pwsh) | Out-String | Invoke-Expression'
   ```

### Linux

1. Install mise (`curl https://mise.run | sh`), rustup (<https://rustup.rs>), PowerShell 7, Git, and Docker Engine with the Compose plugin (<https://docs.docker.com/engine/install/>).
2. Add mise to your shell once, then open a new terminal:

   ```bash
   echo 'eval "$(mise activate bash)"' >> ~/.bashrc
   ```

### Both

From the repository root:

```sh
mise install   # Node, pnpm, just and the cargo tools from mise.toml
just setup     # Rust toolchain, pnpm packages, Playwright browser, git hooks
just doctor    # checks everything and prints the fix for anything missing
```

Rust comes from `rust-toolchain.toml` through rustup, not from mise.

## Commands

Run everything through `just` from the repository root. Run `just` with no arguments to list all recipes.

| Command             | What it does                                                                        |
| ------------------- | ----------------------------------------------------------------------------------- |
| `just dev`          | Start the S3 emulator, the web app on :5173 and the Worker on :8787                 |
| `just fmt`          | Format TypeScript, Markdown, JSON, YAML and Rust                                    |
| `just lint`         | ESLint and Clippy; warnings are errors                                              |
| `just typecheck`    | `tsc` in every package                                                              |
| `just test`         | Unit tests, then the S3 emulator tests (starts and stops the emulator)              |
| `just test-unit`    | Unit and property tests only; no Docker                                             |
| `just e2e`          | Playwright and axe accessibility tests against a local build                        |
| `just bench`        | Hashing benchmarks (`just bench-quick` for a short run)                             |
| `just build`        | Build the web app, the Worker and the Rust crates                                   |
| `just wasm`         | Rebuild the browser hashing module (WebAssembly); commit the changed files          |
| `just fix`          | Apply formatter and auto-fixable lint changes                                       |
| `just ci`           | Everything CI runs. Needs Docker                                                    |
| `just ci-no-docker` | Everything CI runs except the tests that need Docker                                |
| `just coverage`     | Tests with coverage reports                                                         |
| `just audit`        | Check npm and cargo dependencies for known vulnerabilities (pnpm audit, cargo deny) |

### Local sign-in

Cloudflare Access does not run locally. To sign in as a user under `just dev`, put this line in your own `.dev.vars` (gitignored):

```sh
DEV_ACCESS_EMAIL=you@example.com
```

The Worker then treats every request as signed in by that email. It works only when the request host is `localhost`, `127.0.0.1` or `[::1]`, and is ignored everywhere else. Never add it to `.dev.vars.example`: the Deploy button turns that file into the deploy form's fields. The e2e tests set it themselves (`apps/e2e/scripts/serve-worker.ts`).

## Branches, commits and pull requests

- One branch per change. Branch from `main`.
- Write [Conventional Commits](https://www.conventionalcommits.org), for example `fix(worker): reject expired share links`. A `commit-msg` hook, installed by `just setup`, checks the format.
- Keep commits small: one logical change per commit.
- `main` is protected. Every change goes through a pull request, CI must pass, and pull requests are rebase-merged. There are no merge commits.
- CI runs `just ci` on Linux, `just ci-no-docker` on Windows, plus coverage and a dependency audit. Run `just ci` locally before you push.

## Definition of done

A change is done only when:

1. `just ci` passes locally: format check, lint, typecheck, tests and build. No skipped or failing checks.
2. New behaviour has tests, and every new public function and type is documented.
3. Decisions are logged, and the ADRs and `docs/architecture.md` are up to date.
4. The change has had a security review. Say in the pull request what you checked.
5. Commits are small Conventional Commits on the change's branch, and no secrets are staged.

The full engineering standards are in [CLAUDE.md](CLAUDE.md). They apply to people and to coding agents alike.

## Security rules

- Never commit secrets: keys, tokens, passwords or real bucket credentials. This includes test output and error messages.
- Secrets live in `.dev.vars` or `.env.local`. Both are gitignored. Only the example files (`.dev.vars.example`, `.env.example`) are committed.
- Before you push, check what is staged: `git diff --cached --name-only`. No `.env*` or `.dev.vars` file may appear.
- Tests never touch a real bucket or a real Cloudflare account. They use local D1 and R2 (Miniflare) and the Garage emulator from `compose.yaml`. The keys in `compose.yaml` are fixed test values for a throwaway container.
- Found a vulnerability? Do not open a public issue. See [SECURITY.md](SECURITY.md).

## How we record decisions

- Small decisions go in [`docs/decisions/log.md`](docs/decisions/log.md), one line each: date, decision, reason.
- Major decisions get an ADR in [`docs/decisions/`](docs/decisions/README.md), named `NNNN-title.md`. The README there has the template. A decision that changes gets a new ADR that supersedes the old one; the old one stays.

If your change makes a choice someone could reasonably ask "why?" about, log it.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
