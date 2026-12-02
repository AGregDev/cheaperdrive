# Tasks for cheaperdrive (ADR 0015). Run `just` to list them.
#
# Recipes call node, pnpm, cargo and docker through PATH. mise puts the pinned
# tools there: run `mise activate` in your shell profile (see mise.toml), or
# prefix a call with `mise exec --`, for example `mise exec -- just ci`.
#
# PowerShell 7 runs the recipes on Windows, bash on Linux and macOS.
# Recipes whose commands differ per OS have a [windows] and a [unix] variant.

set windows-shell := ["pwsh", "-NoLogo", "-NoProfile", "-Command"]
set shell := ["bash", "-euo", "pipefail", "-c"]

# The `just` binary running this file, for recipes that call other recipes.
just := just_executable()

# Garage S3 API from compose.yaml.
s3_url := "http://127.0.0.1:3900/"

# List the recipes.
default:
    @just --list

# Check that every tool and service is installed and ready.
doctor:
    pwsh -NoLogo -NoProfile -File scripts/doctor.ps1

# `mise exec` below: pnpm may not be on PATH yet right after `mise install`.

# Install the pinned tools and dependencies, then run doctor.
setup: && doctor
    mise install
    rustup toolchain install
    mise exec -- pnpm install --frozen-lockfile

# Start the local S3 emulator and wait until it answers (30 s timeout).
[windows]
[script("pwsh", "-NoLogo", "-NoProfile")]
services-up:
    docker compose up -d s3
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    $deadline = (Get-Date).AddSeconds(30)
    while ($true) {
        try {
            # Any HTTP response counts: Garage answers an S3 error without credentials.
            $null = Invoke-WebRequest -Uri '{{ s3_url }}' -SkipHttpErrorCheck -NoProxy -TimeoutSec 2
            break
        } catch {}
        if ((Get-Date) -gt $deadline) {
            $Host.UI.WriteErrorLine("error: the S3 emulator did not answer at {{ s3_url }} within 30 s. See: docker compose logs s3")
            exit 1
        }
        Start-Sleep -Milliseconds 500
    }
    "S3 emulator is up at {{ s3_url }}"

# Start the local S3 emulator and wait until it answers (30 s timeout).
[unix]
[script("bash", "-euo", "pipefail")]
services-up:
    docker compose up -d s3
    for _ in $(seq 60); do
        # Any HTTP response counts: Garage answers an S3 error without credentials.
        if curl -s -o /dev/null --noproxy '*' --max-time 2 '{{ s3_url }}'; then
            echo "S3 emulator is up at {{ s3_url }}"
            exit 0
        fi
        sleep 0.5
    done
    echo "error: the S3 emulator did not answer at {{ s3_url }} within 30 s. See: docker compose logs s3" >&2
    exit 1

# Stop the local services and delete their containers.
services-down:
    docker compose down

# Run the web app and the Worker with live reload; always stops the services on exit.
[windows]
[script("pwsh", "-NoLogo", "-NoProfile")]
dev:
    $code = 0
    try {
        & '{{ just }}' services-up
        $code = $LASTEXITCODE
        if ($code -eq 0) {
            # wrangler dev needs the assets directory from wrangler.jsonc to exist.
            New-Item -ItemType Directory -Force apps/web/dist | Out-Null
            # Vite on :5173 proxies /api/ and /s/ to wrangler dev on :8787.
            pnpm dev
            $code = $LASTEXITCODE
        }
    } finally {
        & '{{ just }}' services-down
    }
    exit $code

# Run the web app and the Worker with live reload; always stops the services on exit.
[unix]
[script("bash", "-euo", "pipefail")]
dev:
    trap "'{{ just }}' services-down" EXIT
    '{{ just }}' services-up
    # wrangler dev needs the assets directory from wrangler.jsonc to exist.
    mkdir -p apps/web/dist
    # Vite on :5173 proxies /api/ and /s/ to wrangler dev on :8787.
    pnpm dev

# Format all files.
fmt:
    pnpm format
    cargo fmt --all

# Check formatting without changing files.
fmt-check:
    pnpm format:check
    cargo fmt --all --check

# Lint TypeScript and Rust; warnings fail.
lint:
    pnpm lint
    cargo clippy --workspace --all-targets -- -D warnings

# Type-check all TypeScript packages.
typecheck:
    pnpm typecheck

# Run all tests against the local services; always stops them afterwards.
[windows]
[script("pwsh", "-NoLogo", "-NoProfile")]
test:
    $code = 0
    try {
        $steps = @(
            { & '{{ just }}' services-up },
            { & '{{ just }}' _s3-smoke },
            { pnpm test },
            { cargo test --workspace }
        )
        foreach ($step in $steps) {
            & $step
            $code = $LASTEXITCODE
            if ($code -ne 0) { break }
        }
    } finally {
        & '{{ just }}' services-down
    }
    exit $code

# Run all tests against the local services; always stops them afterwards.
[unix]
[script("bash", "-euo", "pipefail")]
test:
    trap "'{{ just }}' services-down" EXIT
    '{{ just }}' services-up
    '{{ just }}' _s3-smoke
    pnpm test
    cargo test --workspace

# Smoke check: the S3 emulator answers with an S3 error document (no credentials sent).
[private]
[windows]
[script("pwsh", "-NoLogo", "-NoProfile")]
_s3-smoke:
    $r = Invoke-WebRequest -Uri '{{ s3_url }}' -SkipHttpErrorCheck -NoProxy -TimeoutSec 5
    if ("$($r.Content)" -notmatch '<Error>') {
        $Host.UI.WriteErrorLine("error: {{ s3_url }} answered HTTP $($r.StatusCode) without an S3 error document")
        exit 1
    }
    "S3 smoke check OK (HTTP $($r.StatusCode))"

# Smoke check: the S3 emulator answers with an S3 error document (no credentials sent).
[private]
[unix]
[script("bash", "-euo", "pipefail")]
_s3-smoke:
    body="$(curl -s --noproxy '*' --max-time 5 '{{ s3_url }}')"
    if [[ "$body" != *"<Error>"* ]]; then
        echo "error: {{ s3_url }} answered without an S3 error document" >&2
        exit 1
    fi
    echo "S3 smoke check OK"

# Build the web app, the Worker bundle and the Rust crates.
build:
    pnpm build
    cargo build --workspace

# Apply all automatic fixes: lint fixes first, then formatting.
fix:
    pnpm lint --fix
    pnpm format
    cargo clippy --fix --allow-dirty --allow-staged --workspace --all-targets
    cargo fmt --all

# Everything CI runs, in CI's order.
ci: fmt-check lint typecheck test build
