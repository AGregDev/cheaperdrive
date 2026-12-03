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
import { queueOrphanStatement } from "./uploads";

/** Sessions expired per run. */
export const EXPIRE_BATCH = 50;
/** Object keys deleted per run, in one storage call. */
export const DELETE_BATCH = 50;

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
 * `expired` and aborts their multipart uploads. The object of a one-part
 * session with a stored part is queued for deletion, unless a version uses
 * its key. All D1 writes go in one batch.
 */
export async function expireUploads(
  db: Db,
  storage: StorageAdapter,
  now: number,
): Promise<ExpireResult> {
  const sessions = await allRows(
    ExpiringRow,
    db
      .prepare(
        `SELECT id, object_key, backend_upload_id FROM upload_sessions
         WHERE status = 'active' AND expires_at <= ?1
         ORDER BY expires_at LIMIT ?2`,
      )
      .bind(now, EXPIRE_BATCH),
  );
  if (sessions.length === 0) {
    return { expired: 0, abortFailures: 0 };
  }
  const results = await db.batch(
    sessions.flatMap((session) => [
      db
        .prepare(
          `UPDATE upload_sessions SET status = 'expired', updated_at = ?2
           WHERE id = ?1 AND status = 'active'`,
        )
        .bind(session.id, now),
      queueOrphanStatement(db, session.id, now),
    ]),
  );
  let expired = 0;
  let abortFailures = 0;
  for (const [index, session] of sessions.entries()) {
    if (results[index * 2]?.meta.changes !== 1) {
      continue;
    }
    expired += 1;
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
  console.log(`jobs: expired ${String(expired)} upload session(s)`);
  return { expired, abortFailures };
}

const QueuedRow = z.object({ object_key: z.string() });

/** What {@link processObjectDeletions} did. */
export interface DeletionResult {
  deleted: number;
  failed: number;
}

/**
 * Deletes up to {@link DELETE_BATCH} queued objects in one storage call. On
 * success their rows go; on failure each row's `attempts` goes up and
 * `last_error` gets a short reason without names or secrets.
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
        `SELECT object_key FROM object_deletions
         WHERE queued_at <= ?1 ORDER BY queued_at, object_key LIMIT ?2`,
      )
      .bind(now, DELETE_BATCH),
  );
  if (queued.length === 0) {
    return { deleted: 0, failed: 0 };
  }
  const keys = queued.map((row) => row.object_key);
  const json = JSON.stringify(keys);
  try {
    await storage.delete(keys);
  } catch (error) {
    const reason = `storage delete failed (${error instanceof Error ? error.name : "unknown"})`;
    await db
      .prepare(
        `UPDATE object_deletions SET attempts = attempts + 1, last_error = ?2
         WHERE object_key IN (SELECT value FROM json_each(?1))`,
      )
      .bind(json, reason)
      .run();
    console.error(`jobs: ${reason} for ${String(keys.length)} object(s)`);
    return { deleted: 0, failed: keys.length };
  }
  await db
    .prepare(
      `DELETE FROM object_deletions
       WHERE object_key IN (SELECT value FROM json_each(?1))`,
    )
    .bind(json)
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
