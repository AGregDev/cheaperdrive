/**
 * Deletes for good what has been in the trash long enough (ADR 0008,
 * ADR 0023). See `trash.ts` for what a mark means.
 *
 * No routes or API schemas here: the scheduled jobs import this file, and
 * schema modules only load after `@hono/zod-openapi` (see `app.ts`).
 */
import { z } from "zod";
import { allRows, firstRow, type Db } from "./db";

/** One day in milliseconds. */
export const DAY_MS = 24 * 60 * 60 * 1000;

/** SQL for the newest mark whose time in the trash is over, at the time `now`. */
export function TRASH_CUTOFF_SQL(now: string): string {
  return `(${now} - (SELECT trash_days FROM retention_settings WHERE id = 1) * ${String(DAY_MS)})`;
}

/**
 * Files deleted per run. Each costs about 15 of the 100,000 rows that Workers
 * Free may write in a day, so a full day of hourly runs uses a third of them.
 */
export const PURGE_BATCH = 100;
/** Folders deleted per pass. */
const FOLDER_BATCH = 100;
/** Passes per run; each deletes the folders that have become empty. */
const FOLDER_PASSES = 3;
/** The most D1 statements in one {@link purgeTrash}. */
export const PURGE_CALLS = 2 + 5 + FOLDER_PASSES;

/** What {@link purgeTrash} did. */
export interface PurgeResult {
  files: number;
  folders: number;
}

/** The folders whose time is over, with what is in them down to the next mark. */
const DUE_FOLDERS = `due_folders (id) AS (
  SELECT id FROM folders
  WHERE trash_root_id IS NOT NULL AND trashed_at <= ?1
  UNION ALL
  SELECT f.id FROM folders f JOIN due_folders d ON f.parent_id = d.id
  WHERE f.trashed_at IS NULL)`;

/**
 * The files among the ids in `?2` that must go: those whose nearest mark is
 * old enough. Every deleting statement asks this again inside the transaction,
 * so a file restored a moment ago stays.
 */
const DUE_FILES = `WITH RECURSIVE walk (file_id, folder_id, mark) AS (
    SELECT f.id, f.folder_id, f.trashed_at
    FROM json_each(?2) j JOIN files f ON f.id = j.value
    UNION ALL
    SELECT walk.file_id, p.parent_id, p.trashed_at
    FROM walk JOIN folders p ON p.id = walk.folder_id WHERE walk.mark IS NULL)
  SELECT file_id FROM walk WHERE mark <= ?1`;

/**
 * Deletes for good up to {@link PURGE_BATCH} files whose time in the trash is
 * over, then folders that are empty. The object keys go to `object_deletions`,
 * with old copies that a move between buckets left, and the storage space goes
 * back to the owner. Safe to run twice at once: each batch is a transaction.
 */
export async function purgeTrash(db: Db, now: number): Promise<PurgeResult> {
  const settings = await firstRow(
    z.object({ cutoff: z.number() }),
    db.prepare(`SELECT ${TRASH_CUTOFF_SQL("?1")} AS cutoff`).bind(now),
  );
  if (settings === undefined) {
    return { files: 0, folders: 0 };
  }
  const { cutoff } = settings;
  const found = await allRows(
    z.object({ id: z.string() }),
    db
      .prepare(
        `WITH RECURSIVE ${DUE_FOLDERS}
         SELECT id FROM files WHERE trash_root_id IS NOT NULL AND trashed_at <= ?1
         UNION ALL
         SELECT f.id FROM due_folders d CROSS JOIN files f ON f.folder_id = d.id
         WHERE f.trashed_at IS NULL
         LIMIT ?2`,
      )
      .bind(cutoff, PURGE_BATCH),
  );
  let files = 0;
  if (found.length > 0) {
    const ids = JSON.stringify(found.map((row) => row.id));
    const results = await db.batch([
      // An old copy waits for the move job's checks, which are about a file
      // that lives on. This one does not.
      db
        .prepare(
          `UPDATE object_deletions SET moved = 0, queued_at = ?3
           WHERE moved = 1 AND object_key IN (
             SELECT object_key FROM versions WHERE file_id IN (${DUE_FILES}))`,
        )
        .bind(cutoff, ids, now),
      db
        .prepare(
          `INSERT INTO object_deletions (storage_id, object_key, queued_at)
           SELECT storage_id, object_key, ?3 FROM versions
           WHERE file_id IN (${DUE_FILES})
           ON CONFLICT (storage_id, object_key) DO UPDATE SET queued_at = ?3, moved = 0`,
        )
        .bind(cutoff, ids, now),
      db
        .prepare(
          `UPDATE users SET bytes_used = max(0, bytes_used - gone.bytes)
           FROM (SELECT f.owner_id, sum(v.size) AS bytes
             FROM versions v JOIN files f ON f.id = v.file_id
             WHERE f.id IN (${DUE_FILES}) GROUP BY f.owner_id) AS gone
           WHERE users.id = gone.owner_id`,
        )
        .bind(cutoff, ids),
      // Versions and share links go with the file (ON DELETE CASCADE).
      db
        .prepare(`DELETE FROM files WHERE id IN (${DUE_FILES}) RETURNING id`)
        .bind(cutoff, ids),
    ]);
    files = results.at(-1)?.results.length ?? 0;
  }
  // From the inside out: a folder can go once nothing is in it. An upload
  // still running into it ends first (expireUploads), or its parts would stay
  // in the bucket. A device's backup folder never goes.
  const emptied = await db.batch(
    Array.from({ length: FOLDER_PASSES }, () =>
      db
        .prepare(
          `DELETE FROM folders WHERE id IN (
             WITH RECURSIVE ${DUE_FOLDERS}
             SELECT d.id FROM due_folders d
             WHERE NOT EXISTS (SELECT 1 FROM folders WHERE parent_id = d.id)
               AND NOT EXISTS (SELECT 1 FROM files WHERE folder_id = d.id)
               AND NOT EXISTS (SELECT 1 FROM upload_sessions
                 WHERE folder_id = d.id AND status = 'active')
               AND NOT EXISTS (SELECT 1 FROM devices WHERE target_folder_id = d.id)
             LIMIT ?2)
           RETURNING id`,
        )
        .bind(cutoff, FOLDER_BATCH),
    ),
  );
  const folders = emptied.reduce((sum, pass) => sum + pass.results.length, 0);
  if (files + folders > 0) {
    console.log(
      `trash: deleted ${String(files)} file(s) and ${String(folders)} folder(s) for good`,
    );
  }
  return { files, folders };
}
