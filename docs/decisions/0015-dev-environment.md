# 0015. Development environment: native Windows 11, mise, just, Docker for services only

- Status: Accepted
- Date: 2026-12-02

## Context

The owner develops on Windows 11 with each repo at `C:\workspace\<name>`. The project needs Node (Worker, frontend, Wrangler) and Rust (CLI, BLAKE3 crate and its WebAssembly build). CI runs on Linux. Local tests need an S3-compatible service to exercise the S3 adapter ([0005](0005-storage-backends.md)).

## Options considered

**A. Native Windows. Tools pinned by mise, tasks in `just`, Docker Desktop only for local services.**

- Pro: the editor, Node and Rust run at full native speed on the repo in `C:\workspace`.
- Pro: one pinned toolchain file; new contributors run one install command.
- Con: Windows-specific setup (MSVC build tools) and two shells to support.

**B. WSL2 with the repo inside the Linux filesystem.**

- Pro: same OS family as CI.
- Con: the repo would no longer live at `C:\workspace\<name>`. Windows tools reach it over a network-style share.

**C. Devcontainer with the repo bind-mounted from `C:\`.**

- Pro: reproducible, identical for every contributor.
- Con: Docker's own guidance says performance is much higher when files are bind-mounted from the Linux filesystem, and advises against bind mounts from `/mnt/c` ([Docker WSL best practices](https://docs.docker.com/desktop/features/wsl/best-practices/)). Builds and file watching on a mounted `C:\` repo are slow.

## Decision

Option A.

- **Rust** uses the MSVC toolchain. It needs Visual Studio Build Tools with the "Desktop development with C++" workload, or at least the MSVC v143 build tools and a Windows 11 SDK ([rustup on Windows](https://rust-lang.github.io/rustup/installation/windows-msvc.html)).
- **Node and other tools** are pinned by [mise](https://mise.jdx.dev/).
- **Tasks** live in a `justfile` ([just](https://just.systems/)). PowerShell 7 is the task shell on Windows; bash runs the same tasks on Linux CI.
- **Docker Desktop** runs local services only, starting with an S3 emulator. It does not run the dev environment.
- No WSL2 and no devcontainer.
- The S3 emulator is chosen in Phase 4. MinIO is not a default: its community edition was scaled back in 2025, starting with the removal of most admin features from its console ([Blocks & Files](https://blocksandfiles.com/2025/06/19/minio-removes-management-features-from-basic-community-edition-object-storage-code/)).

## Consequences

Good:

- Fast local builds and tests on the owner's machine.
- Pinned versions make "works on my machine" problems rarer.
- Docker stays optional for anyone who does not test the S3 adapter.

Bad, costs and risks:

- Visual Studio Build Tools is a large install and a license question for some users (rustup notes that Build Tools require a Visual Studio license).
- Recipes must work in both PowerShell 7 and bash, or use per-OS recipes. The two can drift; CI catches only the Linux side.
- Line endings matter on Windows. `.gitattributes` with LF is deferred to Phase 4 (decision log).
- Contributors on macOS or Linux need the same tools; mise and `just` run there too, but this path is less tested by the owner.
- The local emulator may not match B2 or R2 exactly. Provider-specific behaviour still needs tests against real buckets.
- How `just` selects PowerShell 7 on Windows (for example its `windows-shell` setting) is to verify in Phase 4.

## Open points

None. The S3 emulator choice is already scheduled for Phase 4.
