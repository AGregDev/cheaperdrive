/**
 * Scheduled jobs (ADR 0019 "Object deletes", docs/architecture.md "Upload").
 *
 * The hourly cron expires stale upload sessions and works through the
 * `object_deletions` outbox. Both jobs take the storage adapter and `now`
 * so tests can inject them. Logs carry counts and error names only, never
 * file names, emails or keys.
 */
import { z } from "zod";
import { allRows, d1Message, type Db } from "./db";
import type { StorageAdapter } from "./storage";

// Workers Free allows 50 subrequests per invocation, and every D1 query,
// D1 batch and R2 call counts. One hourly run makes at most:
// - expiry: 1 select, 1 batch, and 1 multipart abort per expired session;
// - outbox: 1 select, 1 storage delete call, and 1 D1 write.
// With EXPIRE_BATCH = 20 that is 2 + 20 + 3 = 25 calls, half the limit, so
// a few retries inside the bindings cannot push a run over it. Whatever is
// left over waits for the next hour.

/** Sessions expired per run, so at most this many multipart aborts per run. */
export const EXPIRE_BATCH = 20;
/** Object keys deleted per run, all in one storage call (R2 takes up to 1,000). */
export const DELETE_BATCH = 50;
/** The most D1 and storage calls one hourly run makes; see the budget above. */
export const HOURLY_CALL_BUDGET = 2 + EXPIRE_BATCH + 3;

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
  storage: StorageAdapter,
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
        `INSERT INTO object_deletions (object_key, queued_at)
         SELECT s.object_key, ?2 FROM upload_sessions s
         WHERE s.id IN (SELECT value FROM json_each(?1)) AND s.status = 'active'
           AND NOT EXISTS (SELECT 1 FROM versions WHERE object_key = s.object_key)
         ON CONFLICT (object_key) DO NOTHING`,
      )
      .bind(ids, now),
    db
      .prepare(
        `UPDATE upload_sessions SET status = 'expired', updated_at = ?2
         WHERE id IN (SELECT value FROM json_each(?1)) AND status = 'active'
         RETURNING id, object_key, backend_upload_id`,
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

const QueuedRow = z.object({ object_key: z.string(), queued_at: z.number() });

/** What {@link processObjectDeletions} did. */
export interface DeletionResult {
  deleted: number;
  failed: number;
}

/**
 * Deletes up to {@link DELETE_BATCH} queued objects in one storage call. On
 * success their rows go, except a row whose `queued_at` changed meanwhile:
 * a late write re-queued that key, and the next run deletes it again. On
 * failure each row's `attempts` goes up and `last_error` gets a short
 * reason without names or secrets.
 */
export async function processObjectDeletions(
  db: Db,
  storage: StorageAdapter,
  now: number,
): Promise<DeletionResult> {
  const queued = await allRows(
    QueuedRow,
    db
      .prepare(
        `SELECT object_key, queued_at FROM object_deletions
         WHERE queued_at <= ?1 ORDER BY queued_at, object_key LIMIT ?2`,
      )
      .bind(now, DELETE_BATCH),
  );
  if (queued.length === 0) {
    return { deleted: 0, failed: 0 };
  }
  const keys = queued.map((row) => row.object_key);
  try {
    await storage.delete(keys);
  } catch (error) {
    const reason = `storage delete failed (${error instanceof Error ? error.name : "unknown"})`;
    await db
      .prepare(
        `UPDATE object_deletions SET attempts = attempts + 1, last_error = ?2
         WHERE object_key IN (SELECT value FROM json_each(?1))`,
      )
      .bind(JSON.stringify(keys), reason)
      .run();
    console.error(`jobs: ${reason} for ${String(keys.length)} object(s)`);
    return { deleted: 0, failed: keys.length };
  }
  await db
    .prepare(
      `DELETE FROM object_deletions AS d
       WHERE EXISTS (SELECT 1 FROM json_each(?1) AS j
                     WHERE d.object_key = j.value ->> '$[0]'
                       AND d.queued_at = j.value ->> '$[1]')`,
    )
    .bind(JSON.stringify(queued.map((row) => [row.object_key, row.queued_at])))
    .run();
  console.log(`jobs: deleted ${String(keys.length)} queued object(s)`);
  return { deleted: keys.length, failed: 0 };
}

/** The hourly jobs in order: expire sessions first, so their objects go in the same run. */
export async function runHourlyJobs(
  db: Db,
  storage: StorageAdapter,
  now: number,
): Promise<void> {
  await expireUploads(db, storage, now);
  await processObjectDeletions(db, storage, now);
}
