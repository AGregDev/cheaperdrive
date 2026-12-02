# 0006. Object keys by ID, folder tree in D1, manifest in the bucket

- Status: Accepted
- Date: 2026-12-02

## Context

Users rename and move files and folders often. Object storage has no rename: a "move" is a copy plus a delete, and the R2 binding has no copy method at all ([R2 Workers API](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/)). At the same time, the first principle says the bucket must be enough to rebuild the folder tree if D1 or the Worker is lost.

## Options considered

**A. Keys by ID; D1 holds the tree; a scheduled job writes `manifest.json` into the bucket.**

- Pro: rename and move are one D1 update. No bytes move.
- Pro: keys never contain user-chosen names, so there are no escaping or length problems.
- Con: the bucket on its own shows only IDs. Restoring names needs the manifest.

**B. Keys mirror the folder path (`photos/2024/beach.jpg`).**

- Pro: the bucket is human-readable in any S3 browser.
- Con: renaming a folder copies and deletes every object below it. With bytes streamed through the Worker, that is slow, costly and easy to interrupt half-way.

**C. Keys by ID, names stored in object metadata only.**

- Pro: each object describes itself.
- Con: rebuilding the tree means a `head` per object, and folder moves still touch every object's metadata.

## Decision

Option A.

- A file's first upload is stored at `files/<id>`.
- Every later version is uploaded straight to `versions/<id>/<versionId>`. Nothing is copied: D1 records each version's object key and which version is current, and the switch to a new version is one D1 batch. The owner chose this on 2026-12-02 because the R2 binding has no copy, so keeping `files/<id>` always current would stream the old bytes through the Worker on every new version.
- So `files/<id>` holds the first version, not always the newest. The manifest names the current object key of every file.
- D1 holds the folder tree, names, versions and permissions.
- A [Cron Trigger](https://developers.cloudflare.com/workers/configuration/cron-triggers/) writes `manifest.json` to the bucket root. It lists the tree, names and current versions.
- The CLI `export` command reads the bucket and the manifest and rebuilds the tree on disk ([0010](0010-rust-backup-cli.md)).

## Consequences

Good:

- Renames and moves are instant and cannot lose data.
- A family can restore with only the bucket and the CLI, without Cloudflare.
- The restore drill (export from bucket plus manifest) can run on every release.

Bad, costs and risks:

- The manifest is only as fresh as its last run. Files uploaded since then are in the bucket but have no name in the manifest. Cron Triggers run in UTC and can be missed for up to 15 minutes after a config change ([Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)).
- A large family may have hundreds of thousands of rows. On Workers Free, a Cron invocation gets 10 ms CPU and 50 subrequests ([limits](https://developers.cloudflare.com/workers/platform/limits/)), and D1 allows 50 queries per invocation ([D1 limits](https://developers.cloudflare.com/d1/platform/limits/)). Building one big JSON string will not fit.
- R2 `put` accepts a stream only if its length is known ([R2 Workers API](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/)), which makes a single streamed manifest harder.
- Anyone who can read the bucket can read the file names in the manifest, as well as the files.

## Open points

- **Large manifests within Worker CPU limits.** Options: stream rows from D1 in pages and write a multipart object; write one manifest shard per folder or per N rows plus a small index; or build the manifest incrementally across several Cron runs. To decide in the slice that builds the manifest job.
- **Files newer than the manifest.** Should `export` put objects missing from the manifest into a recovery folder (for example `unsorted/<id>`)? This avoids silent loss during a restore.
