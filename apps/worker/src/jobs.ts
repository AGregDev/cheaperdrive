/**
 * Scheduled jobs (ADR 0019 "Object deletes", docs/architecture.md "Upload").
 *
 * The hourly cron expires stale upload sessions, purges the trash (trash.ts)
 * and works through the `object_deletions` outbox. The jobs take the storage
 * provider and `now` so tests can inject them. Logs carry counts and error names only, never
 * file names, emails or keys.
 */
import { z } from "zod";
import { allRows, d1Message, type Db } from "./db";
import type { StorageProvider } from "./storages";
import { PURGE_CALLS, purgeTrash } from "./trash";

// Workers Free allows 50 subrequests per invocation, and every D1 query,
// D1 batch and R2 call counts. One hourly run makes at most:
// - expiry: 1 select, 1 batch, and 1 multipart abort per expired session;
// - trash: PURGE_CALLS, with every statement of its batches counted;
// - outbox: 1 select, 1 storage delete call, and 1 D1 write.
// With EXPIRE_BATCH = 20 that is 2 + 20 + 10 + 3 = 35 calls, so a few retries
// inside the bindings cannot push a run over the limit. Whatever is
// left over waits for the next hour.

/** Sessions expired per run, so at most this many multipart aborts per run. */
export const EXPIRE_BATCH = 20;
/** Object keys deleted per run, all in one storage call (R2 takes up to 1,000). */
export const DELETE_BATCH = 200;
/** The most D1 and storage calls one hourly run makes; see the budget above. */
export const HOURLY_CALL_BUDGET = 2 + EXPIRE_BATCH + PURGE_CALLS + 3;

/** The hourly cron expression from `wrangler.jsonc`. */
export const HOURLY_CRON = "0 * * * *";

/** True when a storage error says the multipart upload no longer exists. */
export function isMissingUpload(error: unknown): boolean {
  return /NoSuchUpload|10024|does not exist|not found/iu.test(d1Message(error));
}

const ExpiringRow = z.object({
  id: z.string(),
  object_key: z.string(),
  backend_upload_id: z.string().nullable(),
  storage_id: z.string(),
});

/** What {@link expireUploads} did. */
export interface ExpireResult {
  expired: number;
  abortFailures: number;
}

/**
 * Marks up to {@link EXPIRE_BATCH} active sessions past `expires_at` as
 * `expired`, queues each one's object key for deletion unless a version
 * uses it, and aborts their multipart uploads. The D1 writes go in one
 * batch of two statements.
 */
export async function expireUploads(
  db: Db,
  storages: StorageProvider,
  now: number,
): Promise<ExpireResult> {
  const candidates = await allRows(
    z.object({ id: z.string() }),
    db
      .prepare(
        `SELECT id FROM upload_sessions
         WHERE status = 'active' AND expires_at <= ?1
         ORDER BY expires_at, id LIMIT ?2`,
      )
      .bind(now, EXPIRE_BATCH),
  );
  if (candidates.length === 0) {
    return { expired: 0, abortFailures: 0 };
  }
  const ids = JSON.stringify(candidates.map((row) => row.id));
  // The queue insert runs first, so it sees exactly the sessions that the
  // update then expires: both read `status = 'active'` inside one batch.
  const [, updated] = await db.batch([
    db
      .prepare(
        `INSERT INTO object_deletions (storage_id, object_key, queued_at)
         SELECT s.storage_id, s.object_key, ?2 FROM upload_sessions s
         WHERE s.id IN (SELECT value FROM json_each(?1)) AND s.status = 'active'
           AND NOT EXISTS (SELECT 1 FROM versions WHERE object_key = s.object_key)
         ON CONFLICT (storage_id, object_key) DO NOTHING`,
      )
      .bind(ids, now),
    db
      .prepare(
        `UPDATE upload_sessions SET status = 'expired', updated_at = ?2
         WHERE id IN (SELECT value FROM json_each(?1)) AND status = 'active'
         RETURNING id, object_key, backend_upload_id, storage_id`,
      )
      .bind(ids, now),
  ]);
  const sessions = z.array(ExpiringRow).parse(updated?.results ?? []);
  let abortFailures = 0;
  for (const session of sessions) {
    if (session.backend_upload_id === null) {
      continue;
    }
    try {
      const storage = await storages.byId(session.storage_id);
      await storage.abortMultipart(
        session.object_key,
        session.backend_upload_id,
      );
    } catch (error) {
      if (isMissingUpload(error)) {
        console.warn("jobs: multipart upload already gone, skipped");
      } else {
        abortFailures += 1;
        console.error(
          `jobs: multipart abort failed (${error instanceof Error ? error.name : "unknown"})`,
        );
      }
    }
  }
  console.log(`jobs: expired ${String(sessions.length)} upload session(s)`);
  return { expired: sessions.length, abortFailures };
}

const QueuedRow = z.object({
  storage_id: z.string(),
  object_key: z.string(),
  queued_at: z.number(),
});

/** What {@link processObjectDeletions} did. */
export interface DeletionResult {
  deleted: number;
  failed: number;
}

/**
 * Deletes up to {@link DELETE_BATCH} queued objects of one storage in one
 * call; old copies of moved files are left to the move job. On
 * success their rows go, except a row whose `queued_at` changed meanwhile:
 * a late write re-queued that key, and the next run deletes it again. On
 * failure each row's `attempts` goes up and `last_error` gets a short
 * reason without names or secrets.
 */
export async function processObjectDeletions(
  db: Db,
  storages: StorageProvider,
  now: number,
): Promise<DeletionResult> {
  const candidates = await allRows(
    QueuedRow,
    db
      .prepare(
        `SELECT storage_id, object_key, queued_at FROM object_deletions
         WHERE moved = 0 AND queued_at <= ?1
         ORDER BY attempts, queued_at, object_key LIMIT ?2`,
      )
      .bind(now, DELETE_BATCH),
  );
  // Fewest attempts first, so a broken storage does not hold up the others.
  const storageId = candidates[0]?.storage_id;
  if (storageId === undefined) {
    return { deleted: 0, failed: 0 };
  }
  const queued = candidates.filter((row) => row.storage_id === storageId);
  const keys = queued.map((row) => row.object_key);
  try {
    await (await storages.byId(storageId)).delete(keys);
  } catch (error) {
    const reason = `storage delete failed (${error instanceof Error ? error.name : "unknown"})`;
    await db
      .prepare(
        `UPDATE object_deletions SET attempts = attempts + 1, last_error = ?2
         WHERE storage_id = ?3 AND object_key IN (SELECT value FROM json_each(?1))`,
      )
      .bind(JSON.stringify(keys), reason, storageId)
      .run();
    console.error(`jobs: ${reason} for ${String(keys.length)} object(s)`);
    return { deleted: 0, failed: keys.length };
  }
  await db
    .prepare(
      `DELETE FROM object_deletions AS d
       WHERE d.storage_id = ?2
         AND EXISTS (SELECT 1 FROM json_each(?1) AS j
                     WHERE d.object_key = j.value ->> '$[0]'
                       AND d.queued_at = j.value ->> '$[1]')`,
    )
    .bind(
      JSON.stringify(queued.map((row) => [row.object_key, row.queued_at])),
      storageId,
    )
    .run();
  console.log(`jobs: deleted ${String(keys.length)} queued object(s)`);
  return { deleted: keys.length, failed: 0 };
}

/**
 * The hourly jobs in order: expired sessions and the trash first, so their
 * objects go in the same run. A failed purge does not hold up the outbox.
 */
export async function runHourlyJobs(
  db: Db,
  storages: StorageProvider,
  now: number,
): Promise<void> {
  await expireUploads(db, storages, now);
  try {
    await purgeTrash(db, now);
  } catch (error) {
    console.error(
      `jobs: trash purge failed (${error instanceof Error ? error.name : "unknown"})`,
    );
  }
  await processObjectDeletions(db, storages, now);
}
