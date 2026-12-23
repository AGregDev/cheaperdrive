# 0010. Backup through a one-way Rust CLI

- Status: Accepted
- Date: 2026-12-02
- Changed by: [0024](0024-connected-pcs.md), which replaces the service token with the person's own sign-in, kept in the operating system's store for secrets

## Context

Families keep photos and documents on laptops and want them copied to the drive on a schedule. The browser cannot run in the background or walk large folders reliably. Files backed up this way must appear in the app, in the right folders, with versions and quotas applied. The same tool must restore from the bucket alone ([0006](0006-object-keys-and-manifest.md)).

## Options considered

**A. A Rust CLI that uploads through the Worker API.**

- Pro: one static binary per platform, no runtime to install.
- Pro: reuses the same BLAKE3 crate as the browser, so hashes match ([0001](0001-hosting-on-a-cloudflare-worker.md)).
- Pro: goes through the API, so D1, quotas, versions and the dashboard stay correct.
- Con: a second language, and binaries to build for Windows, macOS and Linux.

**B. Recommend rclone or restic straight to the bucket.**

- Pro: mature tools, nothing to build.
- Con: they bypass D1. Files would not appear in the app, and every device would need bucket keys.
- Note: they remain the recommended way to make a second copy of the bucket.

**C. A Node or TypeScript CLI.**

- Pro: shares code with the Worker.
- Con: needs Node on every family laptop. Hashing in JavaScript is slower than native code.

**D. Cloud-to-cloud backup (for example from Google Drive).**

- Con: OAuth with other providers and long-running copies do not fit Worker limits. Not in v1.

## Decision

Option A. The CLI does a one-way upload of chosen local folders to the drive. It has:

- **BLAKE3 skip:** a file whose hash matches the stored current version is not sent.
- **Resume:** an interrupted run continues upload sessions and sends only missing parts.
- **Dry run:** `--dry-run` lists what would upload and sends nothing.
- **Export:** rebuilds the folder tree on disk from the bucket and `manifest.json`.

It authenticates with an Access service token ([0003](0003-auth-with-cloudflare-access.md)) and may call backup routes only. Local deletions are never sent to the drive. Rust rules: `thiserror` in library crates, `anyhow` only in the CLI binary, `tracing` for logs, and no `unwrap` outside tests.

## Consequences

Good:

- Backed-up files are first-class files in the app, with history and quotas.
- The export command makes the restore drill (bucket plus manifest) testable on every release.
- The dashboard can show the last backup time per device.

Bad, costs and risks:

- Every upload passes through the Worker. A small file needs about three requests (start session, part, complete). Workers Free allows 100,000 requests per day ([limits](https://developers.cloudflare.com/workers/platform/limits/)), so a first backup of tens of thousands of small files may take more than a day on Free.
- One-way means a file deleted locally stays in the drive. This is safe but surprises some users; the docs must say it.
- Hashing every file on each run is slow for large photo libraries. A local cache (path, size, modification time, hash) avoids rehashing unchanged files.
- The service token secret sits on the device. A stolen laptop exposes it until the owner revokes it in Access.
- Unsigned binaries trigger SmartScreen on Windows and Gatekeeper on macOS.

## Open points

- **Where the CLI stores the service token:** the OS credential store (Windows Credential Manager, macOS Keychain) or a config file with restricted permissions. The first is safer; the second is simpler and works headless on Linux.
- **Code signing for release binaries.** Signing certificates cost money each year. The owner should decide whether v1 ships signed binaries.
