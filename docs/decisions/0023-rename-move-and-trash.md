# 0023. Rename, move and trash: one mark per item, and a purge that asks again

- Status: Accepted
- Date: 2026-12-23
- **Related:** changes the part of ADR [0019](0019-d1-schema.md) that marks a whole subtree when a folder is trashed. The columns stay as they are; migration `0003_purge_indexes.sql` only adds indexes. Follows ADR [0008](0008-versions-and-trash.md) (trash for 30 days, hourly purge).

## Context

People rename, move and delete files, one at a time or many at once. ADR 0019 planned to write a mark on every file and folder inside a trashed folder. D1 on Workers Free allows 50 queries per request and 100,000 rows written per day, and each marked file also touches its indexes and the search table. Trashing a folder of 10,000 photos could use up the day's writes for the whole family, and restoring it the same again.

Deleting for good is the only thing cheaperdrive does that nobody can undo, so it needs more care than the rest.

## Options considered

For what trashing a folder writes:

**A. Mark everything inside (ADR 0019).** Pro: each row says by itself whether it is in the trash. Con: the cost above, and two requests at once can leave a subtree half marked.

**B. Mark only the folder.** Pro: one row, whatever is inside, and a restore is one row too. Con: every read must also look at the folders above. The permission check already walks up to the home folder, so it costs nothing extra there.

For lists of items: one request per item, or one request for up to 100 items.

## Decision

Option B, and one request for up to 100 items.

- **What counts as trashed.** An item is in the trash when it has a mark itself or a folder above it has one. Everything that opens items (the app, uploads, share links) checks the folders above in the same query as permission.
- **Answers per item.** `POST /api/items/move`, `/trash`, `/restore` and `/delete` take up to 100 files and folders. They answer `done`, `name_conflict`, `not_found` or `not_allowed` for each, and one that fails does not stop the others. Items of other people are `not_found`.
- **Limits of a move.** Home folders cannot be renamed, moved or trashed. A folder cannot go into itself or into something inside it. The statement that writes the move checks this again, so two moves at once cannot tie a loop. It also checks that the new folder is still outside the trash and that nobody renamed the item meanwhile, else the answer for that item is `not_found`.
- **Taken names.** A move leaves those items where they are and says so. The app then asks: keep both, with a number after the name, or skip. A restore always adds the number, because somebody who wants a file back should get it. When the numbers up to 111 are taken, it picks a random one from 1,000 up.
- **Where a restore puts things.** Into the old folder. When that folder is in the trash or gone, into the home folder. The trash page says which. A folder and something trashed separately inside it, restored in one request, count as this case: the inner item goes to the home folder. The app restores one item at a time.
- **Dates.** Renaming and moving do not change the "Modified" date, which is about the content.
- **Share links** to a trashed item stop working and work again after a restore. They keep working after a rename or a move. An item moved into a shared folder can be opened through that folder's link.
- **Time in the trash.** 30 days from the item's own mark (`retention_settings.trash_days`). For something inside a trashed folder, the nearest mark decides: a file trashed on its own keeps its own 30 days.
- **Deleting for good.** "Delete" on the trash page and "Empty trash" set the mark to 0, which means "now". Such items disappear from every list at once and cannot be restored. The purge does the rest. Emptying covers only what was trashed up to the newest item the person has seen, so something trashed meanwhile on another device stays.
- **The purge** runs right after such a request and in the hourly job. It takes at most 100 files per run, then folders that are empty. Every statement that deletes works out again, inside the same transaction, which files are due. So a file restored a moment earlier stays. Keys of the bucket's objects go to the outbox (`object_deletions`) in that transaction, and the owner gets the space back.
- **Indexes for the purge.** SQLite looks for rows that point at each row it deletes. Three of those foreign keys had no index: `files.current_version_id`, `upload_sessions.folder_id` and `activity_events.actor_share_link_id`. Deleting 100 files out of 10,000 read a million rows, and D1 on Workers Free allows 5 million a day. Migration 0003 adds the indexes.
- **What the purge leaves alone:** folders with an upload still running into them, and the folder a device backs up to.

## Consequences

Good:

- Trashing and restoring cost the same for one file and for a folder of 10,000.
- No change to stored data: `trash_root_id` always holds the item's own id now.

Bad, costs and risks:

- A query that lists files without walking up can show files from a trashed folder. Every new query over files or folders must check this. Search will need it.
- Large deletions free their space slowly: 100 files an hour, so a folder of 10,000 photos takes about four days. It is out of sight at once. A run writes about 1,600 rows, so a full day of runs uses a little over a third of the free plan's daily writes.
- Until the purge has run, trashed files count against the quota, as ADR 0019 decided.
- An upload that finishes in the moment its folder is trashed fails with `not_found`. It can finish after a restore, until the upload expires.
- Each upload writes two more index rows.
- ADR 0019 says that a device's backup folder cannot be trashed. Nothing writes devices yet, so that check comes with the PC app. Until then only the purge respects it.
