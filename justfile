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

# Install the pinned tools, dependencies, the e2e browser and the git hooks, then run doctor.
setup: && doctor
    mise install
    rustup toolchain install
    mise exec -- pnpm install --frozen-lockfile
    mise exec -- pnpm --filter @cheaperdrive/e2e exec playwright install chromium
    mise exec -- pnpm exec lefthook install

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

# Run the unit tests, then the integration tests against the local services.
test: test-unit test-integration

# Run the unit, property and doc tests. No Docker needed.
test-unit:
    pnpm test
    cargo nextest run --workspace
    cargo test --workspace --doc

# Run the integration tests against the S3 emulator; always stops it afterwards.
[windows]
[script("pwsh", "-NoLogo", "-NoProfile")]
test-integration:
    $code = 0
    try {
        $steps = @(
            { & '{{ just }}' services-up },
            { & '{{ just }}' _s3-smoke },
            { pnpm test:integration }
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

# Run the integration tests against the S3 emulator; always stops it afterwards.
[unix]
[script("bash", "-euo", "pipefail")]
test-integration:
    trap "'{{ just }}' services-down" EXIT
    '{{ just }}' services-up
    '{{ just }}' _s3-smoke
    pnpm test:integration

# Run the end-to-end tests (Playwright and axe) against a local build on :8788.
e2e:
    pnpm e2e

# Measure test coverage: lcov files in apps/*/coverage/ and target/lcov.info.
coverage:
    pnpm coverage
    cargo llvm-cov nextest --workspace --lcov --output-path target/lcov.info
    cargo llvm-cov report --summary-only

# Run the hashing benchmarks (criterion; reports in target/criterion/).
bench:
    cargo bench -p cheaperdrive-hash --bench hash

# Run the hashing benchmarks in criterion's quick mode, for a rough number.
bench-quick:
    cargo bench -p cheaperdrive-hash --bench hash -- --quick

# Check dependencies for known vulnerabilities, licenses and sources.
audit:
    pnpm audit
    cargo deny check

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

# Build the web app, the Worker bundle and the Rust crates (hash and hash-wasm also for wasm32).
build:
    pnpm build
    cargo build --workspace
    cargo check -p cheaperdrive-hash -p cheaperdrive-hash-wasm --target wasm32-unknown-unknown

# Where `just wasm` writes the browser hashing module (committed; CI checks it).
wasm_out := "apps/web/src/hash/generated"
wasm_file := "target/wasm32-unknown-unknown/wasm-release/cheaperdrive_hash_wasm.wasm"

# Rebuild the browser hashing module (crates/hash-wasm) into apps/web/src/hash/generated/.
#
# Panic messages of the dependencies keep their source paths in the module.
# CARGO_ENCODED_RUSTFLAGS (not RUSTFLAGS, which splits on spaces) maps the
# cargo home to /cargo and the repo to /cheaperdrive, so no local path ends up
# in the output. rustc joins the rest of a remapped path with the OS
# separator, so on Windows every source directory of the crates compiled into
# the module gets its own mapping ending in '/': then Windows and Linux build
# the same bytes. wasm-bindgen drops the name and producers sections (symbol
# hashes and tool versions, useless in the browser). The last step fails if a
# local path leaked anyway, then prints the SHA-256 of each output file.
[windows]
[script("pwsh", "-NoLogo", "-NoProfile")]
wasm:
    $cargoHome = if ($env:CARGO_HOME) { $env:CARGO_HOME } else { Join-Path $HOME '.cargo' }
    $repo = (Get-Location).Path
    $metadata = cargo metadata --format-version 1 --locked --filter-platform wasm32-unknown-unknown | ConvertFrom-Json
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    $packages = @{}; foreach ($p in $metadata.packages) { $packages[$p.id] = $p }
    $nodes = @{}; foreach ($n in $metadata.resolve.nodes) { $nodes[$n.id] = $n }
    # The crates compiled into the module: normal dependencies, not proc-macro internals.
    $linked = [Collections.Generic.HashSet[string]]::new()
    $queue = [Collections.Generic.Queue[string]]::new()
    $queue.Enqueue(($metadata.packages | Where-Object name -eq 'cheaperdrive-hash-wasm').id)
    while ($queue.Count) {
        $id = $queue.Dequeue()
        if (-not $linked.Add($id) -or $packages[$id].targets.kind -contains 'proc-macro') { continue }
        foreach ($dep in $nodes[$id].deps) { if ($dep.dep_kinds.kind -contains $null) { $queue.Enqueue($dep.pkg) } }
    }
    $map = [ordered] @{ $cargoHome = '/cargo'; $repo = '/cheaperdrive' }
    foreach ($id in $linked) {
        $root = Split-Path -Parent $packages[$id].manifest_path
        foreach ($dir in @($root) + @(Get-ChildItem $root -Directory -Recurse | ForEach-Object FullName)) {
            if ($dir.StartsWith("$cargoHome\")) {
                $map[$dir] = '/cargo/' + $dir.Substring($cargoHome.Length + 1).Replace('\', '/') + '/'
            } elseif ($dir.StartsWith("$repo\")) {
                # Cargo passes workspace members to rustc with paths relative to the repo.
                $relative = $dir.Substring($repo.Length + 1)
                $map[$dir] = '/cheaperdrive/' + $relative.Replace('\', '/') + '/'
                $map[$relative] = $relative.Replace('\', '/') + '/'
            }
        }
    }
    # rustc lets the last matching mapping win, so deeper directories go last.
    $flags = $map.Keys | Sort-Object Length | ForEach-Object { "--remap-path-prefix=$_=$($map[$_])" }
    $env:CARGO_ENCODED_RUSTFLAGS = $flags -join [char] 0x1f
    cargo build -p cheaperdrive-hash-wasm --target wasm32-unknown-unknown --profile wasm-release --locked
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    # A fresh folder, so a stray file in it shows up as deleted in CI's git diff check.
    if (Test-Path '{{ wasm_out }}') { Remove-Item -Recurse -Force '{{ wasm_out }}' }
    wasm-bindgen --target web --out-dir '{{ wasm_out }}' --out-name blake3 --remove-name-section --remove-producers-section '{{ wasm_file }}'
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    $leaks = @($HOME, $cargoHome, $repo) | ForEach-Object { $_; $_ -replace '\\', '/' } | Select-Object -Unique
    foreach ($file in Get-ChildItem '{{ wasm_out }}' -File) {
        $text = [IO.File]::ReadAllText($file.FullName, [Text.Encoding]::Latin1)
        foreach ($leak in $leaks) {
            if ($text.IndexOf($leak, [StringComparison]::OrdinalIgnoreCase) -ge 0) {
                $Host.UI.WriteErrorLine("error: $($file.Name) contains a local path; check the --remap-path-prefix flags")
                exit 1
            }
        }
    }
    Get-ChildItem '{{ wasm_out }}' -File | ForEach-Object { '{0}  {1,8} bytes  {2}' -f (Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLower(), $_.Length, $_.Name }

# Rebuild the browser hashing module (crates/hash-wasm) into apps/web/src/hash/generated/.
#
# See the Windows variant above for the flags. Linux paths already use '/'.
[unix]
[script("bash", "-euo", "pipefail")]
wasm:
    cargo_home="${CARGO_HOME:-$HOME/.cargo}"
    repo="$(pwd)"
    export CARGO_ENCODED_RUSTFLAGS="--remap-path-prefix=${cargo_home}=/cargo"$'\x1f'"--remap-path-prefix=${repo}=/cheaperdrive"
    cargo build -p cheaperdrive-hash-wasm --target wasm32-unknown-unknown --profile wasm-release --locked
    # A fresh folder, so a stray file in it shows up as deleted in CI's git diff check.
    rm -rf '{{ wasm_out }}'
    wasm-bindgen --target web --out-dir '{{ wasm_out }}' --out-name blake3 --remove-name-section --remove-producers-section '{{ wasm_file }}'
    for file in '{{ wasm_out }}'/*; do
        for leak in "$HOME" "$cargo_home" "$repo"; do
            if grep -qiF -- "$leak" "$file"; then
                echo "error: $(basename "$file") contains a local path; check the --remap-path-prefix flags" >&2
                exit 1
            fi
        done
    done
    (cd '{{ wasm_out }}' && for file in *; do printf '%s  %8s bytes  %s\n' "$(sha256sum "$file" | cut -d ' ' -f 1)" "$(wc -c < "$file")" "$file"; done)

# Apply all automatic fixes: lint fixes first, then formatting.
fix:
    pnpm lint --fix
    pnpm format
    cargo clippy --fix --allow-dirty --allow-staged --workspace --all-targets
    cargo fmt --all

# Everything CI runs on Linux, in CI's order. Needs Docker.
ci: fmt-check lint typecheck test e2e build

# Everything except the Docker tests; CI runs this on Windows.
ci-no-docker: fmt-check lint typecheck test-unit e2e build
