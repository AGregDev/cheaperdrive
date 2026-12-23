# 0021. Every version names its storage, and a job moves files between buckets

- Status: Accepted
- Date: 2026-12-23

## Context

ADR [0005](0005-storage-backends.md) lets the owner change from R2 to an S3-compatible bucket in settings, but left open what happens to files that already exist (PRODUCT.md open question 1). The maintainer decided: changing the bucket starts a job in the Worker that copies the files to the new bucket and deletes them from the old one, and the old copies go only after all files have moved, plus 7 days.

A family can have hundreds of gigabytes. A Cron Trigger on Workers Free gets 10 ms of CPU, 50 fetches and 50 D1 queries per run ([limits](https://developers.cloudflare.com/workers/platform/limits/)), so a move takes many runs, and files must stay usable throughout.

## Options considered

**A. One active bucket; block the app during a move.** Pro: no schema change. Con: hours or days without files.

**B. Look in the new bucket first, then in the old one.** Pro: no schema change. Con: an extra request on every read, no record of what is left, and a missing file cannot be told from one not moved yet.

**C. Each version row names its storage.** Pro: every read goes straight to the right bucket, progress is a query, and a move can stop, resume or turn back at any file. Con: a migration, and settings for more than one storage at a time.

**D. A CLI command or rclone instructions.** Pro: no Worker limits. Con: most owners do not use a terminal, and the database would not know where a file is meanwhile.

## Decision

Option C.

- **Location.** `versions` and `upload_sessions` have a `storage_id`: `r2` for the binding, otherwise the ID of a `storage_settings` row. An upload finishes in the storage it started in. There is no foreign key, because `r2` has no row; the job deletes a settings row only when nothing names it.
- **Job.** A Cron Trigger runs every minute. A lease in `job_leases` keeps two runs apart, and every write of a run checks the lease. A run copies up to 20 files. Files above 64 MiB are copied in parts, and each finished part is saved in `storage_copies`, so the next run continues.
- **Switch.** After the copy the job compares its size in the new bucket. Then one D1 batch points the version at the new bucket and queues the old object in `object_deletions` with `moved = 1`. Object keys do not change.
- **Old copies** are deleted 7 days after the last file was copied, and only when no file is left to move. Just before the delete the job looks each file up in its new bucket again. If the new copy is missing or has the wrong size, the version goes back to the old copy and is copied again. If the new bucket does not answer, nothing is deleted. The delete query also skips any object a version still uses. Switching back within that time reuses them.
- **Failures.** A file that fails is tried again after a growing pause, at most 6 hours. After three failures a run leaves that bucket for the next one. A bucket whose saved key does not work counts as a failure too. Saving a working key ends the pauses. The settings page shows how many files are failing.
- **Before saving**, the Worker writes, reads and deletes a probe object under `cheaperdrive-test/`. While the probe exists it looks for it in the other storages. If it is there, both settings name the same bucket, and saving is refused: a move would copy files onto themselves and then delete them. The database write is refused as well if another bucket was saved since the comparison.
- **Credentials** follow ADR [0009](0009-encrypted-s3-credentials.md). The settings ID, endpoint and bucket are bound to the ciphertext as additional data, so a changed row cannot send the key to another host.

## Consequences

Good:

- Files stay readable and writable during a move, and a crash at any point leaves each version pointing at a complete object.
- The owner needs no terminal.

Bad, costs and risks:

- A move is slow: at most 20 files a minute. The family pays for both buckets until 7 days after it ends.
- The copy is checked by size, not by content hash, because hashing would exceed the CPU limit. TLS protects the transfer.
- cheaperdrive uses 3 of the 5 Cron Triggers of a Workers Free account.
- A file deleted for good during a move can keep its old copy for up to 7 days after the move. Purging (slice 4) must account for that.
- If a run stops after a copy but before the switch, and the file is then deleted or the owner picks a third bucket, that one copy stays in the bucket unrecorded. It costs space, not data.
- Saving a new bucket needs the current one to be reachable. If the current bucket is lost, the owner cannot switch in the app.
- Replacing `MASTER_KEY` means entering the bucket key again. The key version column is there, but re-encryption is not built.

## Open points

- Whether Backblaze B2 accepts `UNSIGNED-PAYLOAD` is not in its documentation. The adapter is tested against Garage; a test against a real B2 bucket is still to do.
