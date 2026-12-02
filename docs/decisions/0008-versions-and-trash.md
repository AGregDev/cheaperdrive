# 0008. Version history and trash with time-based purge

- Status: Accepted
- Date: 2026-12-02

## Context

v1 keeps a single cloud copy in one bucket. Version history and trash are the main safety nets against an accidental overwrite or delete. They also cost storage, which the family pays for. The brief sets defaults: the last 10 versions or 30 days, and 30 days in trash, all configurable.

## Options considered

**A. Keep every version and every trashed item until a user deletes them.**

- Pro: nothing is ever lost by a job.
- Con: storage grows without limit. A family editing large files pays for every copy.

**B. Use provider features (bucket versioning and lifecycle rules).**

- Pro: no purge code in the Worker.
- Con: features and rule syntax differ by provider, and R2 is reached through a binding, not the S3 API. The app would need per-provider code and could not show a consistent history.

**C. App-managed retention in D1, enforced by a Cron Trigger.**

- Pro: same behaviour on every backend, shown in one UI.
- Con: we must write and test purge code, and a purge bug can delete data.

## Decision

Option C.

- **Versions.** The current version is always kept. An older version is kept if it is among the last N versions **or** younger than D days. It is purged only when it fails both rules. Defaults: N = 10, D = 30. The owner can change both in settings.
- **Trash.** A deleted item goes to trash. Users can restore it. Items older than 30 days in trash are purged.
- **Purge job.** A [Cron Trigger](https://developers.cloudflare.com/workers/configuration/cron-triggers/) finds expired versions and trash items in D1, deletes the objects, then deletes the rows. Each run handles a small batch and stops; the next run continues.

## Consequences

Good:

- Accidental overwrites and deletes are recoverable for a known time on every backend.
- The settings page can show exactly what is kept and why.

Bad, costs and risks:

- With the "either rule keeps it" reading, a file saved 100 times in 30 days keeps 100 versions until they age out. Storage can spike for heavy editors.
- After purge, data is gone. v1 has no second copy. The UI must say when items will be purged.
- Purge runs within Cron limits. On Workers Free that is 10 ms CPU and 50 subrequests per invocation ([limits](https://developers.cloudflare.com/workers/platform/limits/)) and 50 D1 queries ([D1 limits](https://developers.cloudflare.com/d1/platform/limits/)). The R2 binding's `delete` takes up to 1,000 keys per call ([R2 Workers API](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/)). Batch delete on S3 backends is to verify in slice 3.
- Cron runs can be missed, so a purge may run late. Late is safe; early is not. The job deletes only rows whose expiry has passed, using the database time.
- The order "delete object, then row" can leave a row pointing to a missing object if the run stops in between. The next run must treat "object not found" as already deleted.
- Purge code needs tests that prove it never deletes the current version or a non-expired item.

## Open points

- **Confirm the meaning of "N or D".** This ADR reads it as "keep a version if it satisfies either rule" (the safer reading). The other reading is "delete a version as soon as it breaks either rule", which keeps at most N versions and none older than D days. The owner should confirm.
- **Trash and versions of a deleted file.** When a file is purged from trash, are all its versions purged too? This ADR assumes yes.
