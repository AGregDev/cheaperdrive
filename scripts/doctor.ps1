#!/usr/bin/env pwsh
#Requires -Version 7.0
# Checks the cheaperdrive development environment (ADR 0015).
# Prints one line per item. For anything not OK it prints the command that
# fixes it on this OS. Exits 1 if anything is not OK, else 0.
# Run it with `just doctor` or `pwsh -NoLogo -NoProfile -File scripts/doctor.ps1`.
# It never prints tokens: `gh auth status` output is parsed, not shown.

Set-StrictMode -Version Latest
# Native commands report failure through their exit code; check it explicitly.
$ErrorActionPreference = 'Continue'
$PSNativeCommandUseErrorActionPreference = $false

$repo = Split-Path -Parent $PSScriptRoot
$script:failures = 0

function Write-Check {
    param(
        [ValidateSet('OK', 'MISSING', 'WRONG')] [string] $Status,
        [string] $Item,
        [string] $Detail = '',
        [string[]] $Fix = @()
    )
    $color = if ($Status -eq 'OK') { 'Green' } else { 'Red' }
    Write-Host ('{0,-8}' -f $Status) -ForegroundColor $color -NoNewline
    Write-Host (" $Item" + $(if ($Detail) { ": $Detail" } else { '' }))
    foreach ($line in $Fix) { Write-Host "         fix: $line" }
    if ($Status -ne 'OK') { $script:failures++ }
}

function Test-Tool([string] $Name) {
    [bool] (Get-Command $Name -CommandType Application -ErrorAction SilentlyContinue)
}

# Runs a native command and returns its exit code and output (stdout + stderr).
function Invoke-Tool([string] $Exe, [string[]] $Arguments) {
    $output = & $Exe @Arguments 2>&1 | ForEach-Object { "$_" }
    [pscustomobject] @{ Code = $LASTEXITCODE; Output = ($output -join "`n").Trim() }
}

# Returns the first capture group of $Pattern in $Path, or $null.
function Read-Pin([string] $Path, [string] $Pattern) {
    if (-not (Test-Path $Path)) { return $null }
    $m = [regex]::Match((Get-Content -Raw $Path), $Pattern, 'Multiline')
    if ($m.Success) { $m.Groups[1].Value } else { $null }
}

$miseActivate = if ($IsWindows) {
    "Add-Content `$PROFILE '(&mise activate pwsh) | Out-String | Invoke-Expression'   # then open a new shell"
} else {
    "echo 'eval `"`$(mise activate bash)`"' >> ~/.bashrc   # then open a new shell"
}

# 1. Visual Studio Build Tools with the C++ x64 toolset (Windows only; Rust's MSVC target needs it).
if ($IsWindows) {
    $item = 'Visual Studio C++ x64 build tools'
    $vsFix = 'winget install --id Microsoft.VisualStudio.BuildTools --exact --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"'
    $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
    $found = $null
    if (Test-Path $vswhere) {
        $r = Invoke-Tool $vswhere @('-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-format', 'json')
        if ($r.Code -eq 0 -and $r.Output) { $found = @($r.Output | ConvertFrom-Json) | Select-Object -First 1 }
    }
    if ($found) {
        Write-Check OK $item "$($found.displayName) $($found.installationVersion)"
    } else {
        Write-Check MISSING $item -Fix $vsFix
    }
}

# 2. mise
if (Test-Tool mise) {
    Write-Check OK 'mise' ((Invoke-Tool mise @('--version')).Output -split '\s+' | Select-Object -First 1)
} else {
    $fix = if ($IsWindows) { 'winget install --id jdx.mise --exact' } else { 'curl https://mise.run | sh' }
    Write-Check MISSING 'mise' -Fix $fix
}

# 3. rustup and the toolchain pinned in rust-toolchain.toml
$toolchainFile = Join-Path $repo 'rust-toolchain.toml'
$channel = Read-Pin $toolchainFile '^\s*channel\s*=\s*"([^"]+)"'
if (-not (Test-Tool rustup)) {
    $fix = if ($IsWindows) { 'winget install --id Rustlang.Rustup --exact' } else { "curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh" }
    Write-Check MISSING 'rustup' -Fix $fix
} elseif (-not $channel) {
    Write-Check MISSING 'Rust toolchain' 'no channel found in rust-toolchain.toml' -Fix 'restore rust-toolchain.toml from git'
} else {
    $savedAutoInstall = $env:RUSTUP_AUTO_INSTALL
    $env:RUSTUP_AUTO_INSTALL = '0'   # never install anything while checking
    Push-Location $repo
    try {
        $activeResult = Invoke-Tool rustup @('show', 'active-toolchain')
        $active = ($activeResult.Output -split '\s+' | Select-Object -First 1)
        $installed = @((Invoke-Tool rustup @('toolchain', 'list')).Output -split "`n" | ForEach-Object { ($_ -split '\s+')[0] })
        $installFix = "rustup toolchain install   # in $repo"
        if ($activeResult.Code -ne 0) {
            # With auto-install off, rustup fails here when the pinned toolchain is not installed yet.
            Write-Check MISSING "Rust toolchain $channel" -Fix $installFix
        } elseif ($IsWindows -and $active -notlike '*-x86_64-pc-windows-msvc') {
            Write-Check WRONG "Rust toolchain $channel" "active toolchain is '$active', host must be x86_64-pc-windows-msvc" -Fix @(
                'rustup set default-host x86_64-pc-windows-msvc',
                $installFix)
        } elseif ($active -notlike "$channel-*" -and $active -ne $channel) {
            Write-Check WRONG "Rust toolchain $channel" "active toolchain is '$active' (an override or RUSTUP_TOOLCHAIN wins over rust-toolchain.toml)" -Fix @(
                "rustup override unset --path $repo",
                $(if ($IsWindows) { 'Remove-Item Env:RUSTUP_TOOLCHAIN' } else { 'unset RUSTUP_TOOLCHAIN' }))
        } elseif ($installed -notcontains $active) {
            Write-Check MISSING "Rust toolchain $active" -Fix $installFix
        } elseif ((Invoke-Tool cargo @('fmt', '--version')).Code -ne 0 -or (Invoke-Tool cargo @('clippy', '--version')).Code -ne 0) {
            Write-Check MISSING "rustfmt and clippy for $active" -Fix 'rustup component add rustfmt clippy'
        } else {
            Write-Check OK "Rust toolchain $active"
        }
    } finally {
        Pop-Location
        $env:RUSTUP_AUTO_INSTALL = $savedAutoInstall
    }
}

# 4. Node, pnpm and just at the versions pinned in mise.toml
$miseToml = Join-Path $repo 'mise.toml'
$pins = [ordered] @{
    node = Read-Pin $miseToml '^\s*node\s*=\s*"([^"]+)"'
    pnpm = Read-Pin $miseToml '^\s*pnpm\s*=\s*"([^"]+)"'
    just = Read-Pin $miseToml '^\s*just\s*=\s*"([^"]+)"'
}
$packageManager = Read-Pin (Join-Path $repo 'package.json') '"packageManager"\s*:\s*"pnpm@([^"]+)"'
foreach ($tool in $pins.Keys) {
    $want = $pins[$tool]
    if (-not (Test-Tool $tool)) {
        Write-Check MISSING "$tool $want" -Fix @('mise install', $miseActivate)
        continue
    }
    $have = ((Invoke-Tool $tool @('--version')).Output -replace '^(v|just\s+)', '' -split '\s+' | Select-Object -First 1)
    if ($have -ne $want) {
        Write-Check WRONG "$tool $want" "found $have on PATH" -Fix @('mise install', $miseActivate)
    } elseif ($tool -eq 'pnpm' -and $packageManager -ne $want) {
        Write-Check WRONG "pnpm $want" "package.json packageManager is pnpm@$packageManager" -Fix 'make mise.toml and package.json "packageManager" name the same pnpm version'
    } else {
        Write-Check OK "$tool $have"
    }
}

# 4b. wasm-bindgen CLI for `just wasm`: mise.toml and the crate's exact wasm-bindgen pin must agree
$wbWant = Read-Pin $miseToml '^\s*"github:wasm-bindgen/wasm-bindgen"\s*=\s*"([^"]+)"'
$wbCrate = Read-Pin (Join-Path $repo 'crates/hash-wasm/Cargo.toml') '^\s*wasm-bindgen\s*=\s*"=([^"]+)"'
if ($wbWant -and $wbCrate -and $wbWant -ne $wbCrate) {
    Write-Check WRONG "wasm-bindgen $wbWant" "crates/hash-wasm/Cargo.toml pins wasm-bindgen =$wbCrate" -Fix 'make mise.toml and crates/hash-wasm/Cargo.toml name the same wasm-bindgen version'
} elseif (-not (Test-Tool wasm-bindgen)) {
    Write-Check MISSING "wasm-bindgen $wbWant" -Fix @('mise install', $miseActivate)
} else {
    $have = ((Invoke-Tool wasm-bindgen @('--version')).Output -replace '^wasm-bindgen\s+', '' -split '\s+' | Select-Object -First 1)
    if ($have -ne $wbWant) {
        Write-Check WRONG "wasm-bindgen $wbWant" "found $have on PATH" -Fix @('mise install', $miseActivate)
    } else {
        Write-Check OK "wasm-bindgen $have"
    }
}

# 5. Docker: CLI, a running engine, and Compose 2.23.1+ (compose.yaml uses inline `configs.content`)
if (-not (Test-Tool docker)) {
    $fix = if ($IsWindows) {
        @('winget install --id Docker.DockerDesktop --exact', 'then start Docker Desktop and accept its license')
    } elseif ($IsMacOS) {
        @('brew install --cask docker', 'then start Docker Desktop and accept its license')
    } else {
        'install Docker Engine and the Compose plugin: https://docs.docker.com/engine/install/'
    }
    Write-Check MISSING 'Docker' -Fix $fix
} else {
    $info = Invoke-Tool docker @('info', '--format', '{{.ServerVersion}}')
    if ($info.Code -eq 0) {
        Write-Check OK 'Docker engine' "running, server $($info.Output)"
    } else {
        $fix = if ($IsWindows) {
            @("Start-Process `"`$env:ProgramFiles\Docker\Docker\Docker Desktop.exe`"", 'then accept its license if asked and wait until the engine is running')
        } elseif ($IsMacOS) {
            'open -a Docker'
        } else {
            'sudo systemctl start docker'
        }
        Write-Check MISSING 'Docker engine' 'not running' -Fix $fix
    }

    $compose = Invoke-Tool docker @('compose', 'version', '--short')
    $composeVersion = $null
    if ($compose.Code -eq 0) { [void] [version]::TryParse(($compose.Output -replace '^v', '' -replace '[-+].*$', ''), [ref] $composeVersion) }
    $composeFix = if ($IsWindows) { 'winget upgrade --id Docker.DockerDesktop --exact' } elseif ($IsMacOS) { 'brew upgrade --cask docker' } else { 'install or upgrade the Compose plugin: https://docs.docker.com/compose/install/linux/' }
    if (-not $composeVersion) {
        Write-Check MISSING 'Docker Compose v2.23.1+' -Fix $composeFix
    } elseif ($composeVersion -lt [version] '2.23.1') {
        Write-Check WRONG 'Docker Compose v2.23.1+' "found $composeVersion" -Fix $composeFix
    } else {
        Write-Check OK "Docker Compose $composeVersion"
    }
}

# 6. GitHub CLI signed in (only the account name is shown, never the token)
if (-not (Test-Tool gh)) {
    $fix = if ($IsWindows) { 'winget install --id GitHub.cli --exact' } elseif ($IsMacOS) { 'brew install gh' } else { 'https://github.com/cli/cli/blob/trunk/docs/install_linux.md' }
    Write-Check MISSING 'GitHub CLI' -Fix @($fix, 'then: gh auth login')
} else {
    $auth = Invoke-Tool gh @('auth', 'status', '--active', '--hostname', 'github.com')
    $account = [regex]::Match($auth.Output, 'account (\S+)').Groups[1].Value
    if ($auth.Code -eq 0) {
        Write-Check OK 'GitHub CLI' "signed in as $account"
    } else {
        Write-Check MISSING 'GitHub CLI sign-in' -Fix 'gh auth login'
    }
}

Write-Host ''
if ($script:failures -gt 0) {
    Write-Host "$($script:failures) item(s) need attention." -ForegroundColor Red
    exit 1
}
Write-Host 'All checks passed.' -ForegroundColor Green
exit 0
