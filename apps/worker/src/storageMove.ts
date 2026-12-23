/**
 * The move job (ADR 0021): copies files from every other storage to the
 * active one, and deletes the old copies {@link KEEP_OLD_COPIES_MS} after
 * the last file was copied.
 *
 * It runs every minute and keeps no state of its own beyond D1: a file needs
 * moving when its version names another storage. A copy is checked by size in
 * the new bucket before the version is switched to it. The lease keeps two
 * runs apart, and every write of a run is guarded by it. Logs carry counts
 * and error names only.
 */
import { MAX_PARTS } from "@cheaperdrive/api";
import { z } from "zod";
import { allRows, firstRow, type Db } from "./db";
import { isMissingUpload } from "./jobs";
import { S3Error } from "./s3";
import type { StorageAdapter } from "./storage";
import {
  R2_STORAGE_ID,
  storageIds,
  type StorageIds,
  type StorageProvider,
} from "./storages";
import { uuidv7 } from "./uuid";

/** The move job's cron expression from `wrangler.jsonc`. */
export const MOVE_CRON = "* * * * *";
/** Old copies stay this long after the last file was copied. */
export const KEEP_OLD_COPIES_MS = 7 * 24 * 60 * 60 * 1000;
/** Most files one run works on; keeps a run inside 10 ms of CPU on Workers Free. */
export const MOVE_BATCH = 20;
/** Old copies deleted per run. Each is first looked up in its new bucket, one fetch. */
export const PURGE_BATCH = 40;

const MIB = 1024 * 1024;
/** Files above this size are copied in parts, at least this large each. */
export const COPY_PART_SIZE = 64 * MIB;
/** A run starts no new work after this long; the platform stops it at 15 minutes. */
const RUN_LIMIT_MS = 8 * 60 * 1000;
/** Renewed with every write, so it must outlast one file or part. */
const LEASE_MS = 5 * 60 * 1000;
const LEASE_NAME = "storage_move";
/** A run leaves a storage after this many failures: the storage itself is the problem. */
const MAX_FAILURES = 3;
const MAX_BACKOFF_MS = 6 * 60 * 60 * 1000;
/** An unused storage's settings are kept this long, for requests still using it. */
const RETIRE_AFTER_MS = 24 * 60 * 60 * 1000;

/**
 * Workers Free allows 50 fetches and 50 D1 queries per invocation. Setup,
 * purge and cleanup take fewer than 10 of the D1 queries.
 */
const FETCH_BUDGET = 45;
const QUERY_BUDGET = 40;

/** Test hooks for {@link runStorageMove}. */
export interface MoveOptions {
  /** The clock. Default: `Date.now`. */
  clock?: () => number;
  /** Replaces {@link COPY_PART_SIZE}. */
  partSize?: number;
}

/** What one run did. */
export interface MoveResult {
  moved: number;
  parts: number;
  failed: number;
  purged: number;
}

const Part = z.object({ partNumber: z.int().positive(), etag: z.string() });
const Parts = z.array(Part);

const CandidateRow = z.object({
  id: z.string(),
  object_key: z.string(),
  size: z.number(),
  backend_upload_id: z.string().nullable(),
  part_size: z.number().nullable(),
  parts: z.string().nullable(),
  kept: z.number(),
});
type Candidate = z.infer<typeof CandidateRow>;

const LEASE_GUARD = (holder: string) =>
  `EXISTS (SELECT 1 FROM job_leases WHERE name = '${LEASE_NAME}' AND holder = ${holder})`;

/** Raised when another run took the lease over; this run stops at once. */
class LeaseLostError extends Error {
  constructor() {
    super("move: lease lost");
    this.name = "LeaseLostError";
  }
}

/** One run's identity, clock and remaining budget. */
class Run {
  readonly holder = uuidv7();
  readonly result: MoveResult = { moved: 0, parts: 0, failed: 0, purged: 0 };
  readonly #startedAt: number;
  #fetches = 0;
  #queries = 0;

  constructor(
    readonly db: Db,
    readonly storages: StorageProvider,
    readonly clock: () => number,
    readonly partSize: number,
  ) {
    this.#startedAt = clock();
  }

  /** Reserves calls, or returns false when the run should end. */
  take(fetches: number, queries: number): boolean {
    if (
      this.#fetches + fetches > FETCH_BUDGET ||
      this.#queries + queries > QUERY_BUDGET ||
      this.clock() - this.#startedAt > RUN_LIMIT_MS
    ) {
      return false;
    }
    this.#fetches += fetches;
    this.#queries += queries;
    return true;
  }

  /** Extends the lease; goes into the batch of every write. */
  renew(): D1PreparedStatement {
    return this.db
      .prepare(
        `UPDATE job_leases SET expires_at = ?2
         WHERE name = '${LEASE_NAME}' AND holder = ?1 RETURNING name`,
      )
      .bind(this.holder, this.clock() + LEASE_MS);
  }

  /** Runs lease-guarded statements in one batch and renews the lease. */
  async write(...statements: D1PreparedStatement[]): Promise<D1Result[]> {
    const [renewed, ...results] = await this.db.batch([
      this.renew(),
      ...statements,
    ]);
    if (renewed?.results.length !== 1) {
      throw new LeaseLostError();
    }
    return results;
  }
}

async function acquireLease(run: Run): Promise<boolean> {
  const now = run.clock();
  const row = await firstRow(
    z.object({ holder: z.string() }),
    run.db
      .prepare(
        `INSERT INTO job_leases (name, holder, expires_at)
         VALUES ('${LEASE_NAME}', ?1, ?2)
         ON CONFLICT (name) DO UPDATE
         SET holder = excluded.holder, expires_at = excluded.expires_at
         WHERE job_leases.expires_at <= ?3
         RETURNING holder`,
      )
      .bind(run.holder, now + LEASE_MS, now),
  );
  return row !== undefined;
}

/** A storage call costs a fetch only when it leaves Cloudflare. */
function cost(storageId: string): number {
  return storageId === R2_STORAGE_ID ? 0 : 1;
}

/** What the copy steps need to know about one file. */
interface Job {
  file: Candidate;
  sourceId: string;
  targetId: string;
  source: StorageAdapter;
  target: StorageAdapter;
}

/**
 * Points the version at the new copy and marks the old one for deletion. If
 * the file was deleted meanwhile, the new copy is queued for deletion.
 */
async function switchOver(run: Run, job: Job): Promise<void> {
  const { file, sourceId, targetId } = job;
  const holds = `EXISTS (SELECT 1 FROM versions WHERE id = ?1 AND storage_id = ?2)`;
  await run.write(
    run.db
      .prepare(
        `UPDATE versions SET storage_id = ?2
         WHERE id = ?1 AND storage_id = ?3 AND ${LEASE_GUARD("?4")}`,
      )
      .bind(file.id, targetId, sourceId, run.holder),
    run.db
      .prepare(
        `INSERT INTO object_deletions (storage_id, object_key, queued_at, moved)
         SELECT ?3, ?4, ?5, 1 WHERE ${holds} AND ${LEASE_GUARD("?6")}
         ON CONFLICT (storage_id, object_key)
         DO UPDATE SET queued_at = excluded.queued_at, moved = 1`,
      )
      .bind(
        file.id,
        targetId,
        sourceId,
        file.object_key,
        run.clock(),
        run.holder,
      ),
    // The bucket may still list this key as an old copy from an earlier move.
    run.db
      .prepare(
        `DELETE FROM object_deletions
         WHERE storage_id = ?2 AND object_key = ?3 AND ${holds} AND ${LEASE_GUARD("?4")}`,
      )
      .bind(file.id, targetId, file.object_key, run.holder),
    run.db
      .prepare(
        `INSERT INTO object_deletions (storage_id, object_key, queued_at)
         SELECT ?2, ?3, ?4 WHERE NOT EXISTS (SELECT 1 FROM versions WHERE id = ?1)
           AND ${LEASE_GUARD("?5")}
         ON CONFLICT (storage_id, object_key)
         DO UPDATE SET queued_at = excluded.queued_at, moved = 0`,
      )
      .bind(file.id, targetId, file.object_key, run.clock(), run.holder),
    run.db
      .prepare(
        `DELETE FROM storage_copies WHERE version_id = ?1 AND ${LEASE_GUARD("?2")}`,
      )
      .bind(file.id, run.holder),
  );
  run.result.moved += 1;
}

/** Throws unless the new bucket holds the file at its full size. */
async function checkCopy(job: Job): Promise<void> {
  const stored = await job.target.head(job.file.object_key);
  if (stored?.size !== job.file.size) {
    throw new Error("move: the copy is missing or has the wrong size");
  }
}

async function readSource(
  job: Job,
  range?: { offset: number; length: number },
): Promise<ReadableStream> {
  const object = await job.source.get(job.file.object_key, range);
  if (object === null) {
    throw new Error("move: the file is missing from its bucket");
  }
  if (object.size !== job.file.size) {
    await object.body.cancel();
    throw new Error("move: the stored file has the wrong size");
  }
  return object.body;
}

/** Copies a file that fits one request. Returns false when the budget is spent. */
async function copyWhole(run: Run, job: Job): Promise<boolean> {
  if (!run.take(cost(job.sourceId) + 2 * cost(job.targetId), 1)) {
    return false;
  }
  const { size, object_key: key } = job.file;
  const body = size === 0 ? null : await readSource(job);
  await job.target.put(key, body, size);
  await checkCopy(job);
  await switchOver(run, job);
  return true;
}

function saveCopy(
  run: Run,
  job: Job,
  uploadId: string | null,
  partSize: number | null,
  parts: z.infer<typeof Parts>,
): Promise<D1Result[]> {
  return run.write(
    run.db
      .prepare(
        `INSERT INTO storage_copies
           (version_id, target_id, object_key, backend_upload_id, part_size, parts)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE ${LEASE_GUARD("?7")}
         ON CONFLICT (version_id) DO UPDATE SET target_id = excluded.target_id,
           backend_upload_id = excluded.backend_upload_id,
           part_size = excluded.part_size, parts = excluded.parts`,
      )
      .bind(
        job.file.id,
        job.targetId,
        job.file.object_key,
        uploadId,
        partSize,
        JSON.stringify(parts),
        run.holder,
      ),
  );
}

/**
 * Copies a large file part by part, saving each part, so the next run goes
 * on where this one stops. Returns false when the budget is spent.
 */
async function copyInParts(run: Run, job: Job): Promise<boolean> {
  const { file, source, target } = job;
  const key = file.object_key;
  const perPart = cost(job.sourceId) + cost(job.targetId);
  let uploadId = file.backend_upload_id;
  let partSize = file.part_size;
  const parts = file.parts === null ? [] : Parts.parse(JSON.parse(file.parts));
  if (uploadId === null || partSize === null) {
    if (!run.take(cost(job.targetId), 1)) {
      return false;
    }
    partSize = Math.max(
      run.partSize,
      Math.ceil(file.size / MAX_PARTS / MIB) * MIB,
    );
    parts.length = 0;
    uploadId = await target.createMultipart(key);
    await saveCopy(run, job, uploadId, partSize, parts);
  }
  try {
    const partCount = Math.ceil(file.size / partSize);
    while (parts.length < partCount) {
      if (!run.take(perPart, 1)) {
        return false;
      }
      const offset = parts.length * partSize;
      const length = Math.min(partSize, file.size - offset);
      const object = await source.get(key, { offset, length });
      if (object === null) {
        throw new Error("move: the file is missing from its bucket");
      }
      parts.push(
        await target.uploadPart(
          key,
          uploadId,
          parts.length + 1,
          object.body,
          length,
        ),
      );
      await saveCopy(run, job, uploadId, partSize, parts);
      run.result.parts += 1;
    }
    if (!run.take(3 * cost(job.targetId), 1)) {
      return false;
    }
    try {
      await target.completeMultipart(key, uploadId, parts);
    } catch (error) {
      // An earlier run may have completed it and stopped before the switch.
      if ((await target.head(key))?.size !== file.size) {
        throw error;
      }
    }
    await checkCopy(job);
  } catch (error) {
    if (isMissingUpload(error)) {
      // The bucket dropped the upload: the next attempt starts over.
      await saveCopy(run, job, null, null, []);
    }
    throw error;
  }
  await switchOver(run, job);
  return true;
}

/** Copies one file. Returns false when the budget is spent. */
async function copyFile(run: Run, job: Job): Promise<boolean> {
  // An old copy from an earlier move is still there: versions never change,
  // so switching back needs no copying.
  if (job.file.kept === 1) {
    if (!run.take(cost(job.targetId), 1)) {
      return false;
    }
    const kept = await job.target.head(job.file.object_key);
    if (kept?.size === job.file.size) {
      await switchOver(run, job);
      return true;
    }
  }
  return job.file.size > run.partSize
    ? copyInParts(run, job)
    : copyWhole(run, job);
}

/** Records a failed attempt; the file is tried again after a growing pause. */
async function recordFailure(
  run: Run,
  job: Pick<Job, "file" | "targetId">,
  error: unknown,
): Promise<void> {
  const name = error instanceof Error ? error.name : "unknown";
  run.result.failed += 1;
  console.error(`move: copy failed (${name})`);
  const now = run.clock();
  await run.write(
    run.db
      .prepare(
        `INSERT INTO storage_copies
           (version_id, target_id, object_key, attempts, retry_at, last_error)
         SELECT ?1, ?2, ?3, 1, ?4 + 60000, ?5 WHERE ${LEASE_GUARD("?6")}
         ON CONFLICT (version_id) DO UPDATE SET attempts = attempts + 1,
           retry_at = ?4 + min(60000 << min(attempts, 12), ${String(MAX_BACKOFF_MS)}),
           last_error = excluded.last_error`,
      )
      .bind(
        job.file.id,
        job.targetId,
        job.file.object_key,
        now,
        name,
        run.holder,
      ),
  );
}

/**
 * Copies files from one storage to the active one. A copy still recorded for
 * another target waits until {@link dropStaleCopies} has cancelled it.
 * Returns false to end the run.
 */
async function moveFrom(
  run: Run,
  sourceId: string,
  targetId: string,
): Promise<boolean> {
  if (!run.take(0, 3)) {
    return false;
  }
  const files = await allRows(
    CandidateRow,
    run.db
      .prepare(
        `SELECT v.id, v.object_key, v.size, c.backend_upload_id, c.part_size,
           c.parts, EXISTS (SELECT 1 FROM object_deletions d WHERE d.storage_id = ?2
             AND d.object_key = v.object_key AND d.moved = 1) AS kept
         FROM versions v LEFT JOIN storage_copies c ON c.version_id = v.id
         WHERE v.storage_id = ?1
           AND ifnull(c.target_id, ?2) = ?2 AND ifnull(c.retry_at, 0) <= ?3
         ORDER BY v.id LIMIT ?4`,
      )
      .bind(sourceId, targetId, run.clock(), MOVE_BATCH),
  );
  if (files.length === 0) {
    return true;
  }
  let failures = 0;
  for (const file of files) {
    try {
      // Opened here, so a storage whose key does not work counts as a failure
      // the owner sees. The provider keeps a storage it has opened.
      const source = await run.storages.byId(sourceId);
      const target = await run.storages.byId(targetId);
      const job = { file, sourceId, targetId, source, target };
      if (!(await copyFile(run, job))) {
        return false;
      }
    } catch (error) {
      if (error instanceof LeaseLostError) {
        throw error;
      }
      await recordFailure(run, { file, targetId }, error);
      failures += 1;
      if (failures >= MAX_FAILURES) {
        // The other storages may still work.
        return true;
      }
    }
  }
  return files.length < MOVE_BATCH;
}

const StaleCopyRow = z.object({
  version_id: z.string(),
  target_id: z.string(),
  object_key: z.string(),
  backend_upload_id: z.string().nullable(),
});

/**
 * Drops copies in progress that lead nowhere: the file is gone or already in
 * the target, or the target is no longer the active storage.
 */
async function dropStaleCopies(run: Run, activeId: string): Promise<void> {
  if (!run.take(0, 2)) {
    return;
  }
  const isStale = `(target_id <> ?1 OR NOT EXISTS (SELECT 1 FROM versions v
    WHERE v.id = storage_copies.version_id AND v.storage_id <> storage_copies.target_id))`;
  await run.write(
    run.db
      .prepare(
        `DELETE FROM storage_copies
         WHERE backend_upload_id IS NULL AND ${isStale} AND ${LEASE_GUARD("?2")}`,
      )
      .bind(activeId, run.holder),
  );
  const stale = await allRows(
    StaleCopyRow,
    run.db
      .prepare(
        `SELECT version_id, target_id, object_key, backend_upload_id
         FROM storage_copies WHERE ${isStale} LIMIT 5`,
      )
      .bind(activeId),
  );
  for (const copy of stale) {
    if (!run.take(cost(copy.target_id), 2)) {
      return;
    }
    if (copy.backend_upload_id !== null) {
      try {
        const storage = await run.storages.byId(copy.target_id);
        await storage.abortMultipart(copy.object_key, copy.backend_upload_id);
      } catch (error) {
        // Buckets cancel unfinished uploads by their lifecycle rule.
        console.warn(
          `move: multipart abort failed (${error instanceof Error ? error.name : "unknown"})`,
        );
      }
    }
    await run.write(
      run.db
        .prepare(
          `DELETE FROM storage_copies WHERE version_id = ?1 AND ${LEASE_GUARD("?2")}`,
        )
        .bind(copy.version_id, run.holder),
    );
  }
}

const DueRow = z.object({
  storage_id: z.string(),
  object_key: z.string(),
  /** The version that uses this key in another storage; null once deleted. */
  version_id: z.string().nullable(),
  version_storage_id: z.string().nullable(),
  size: z.number().nullable(),
});
type Due = z.infer<typeof DueRow>;

/**
 * Whether the file is safe without its old copy: the storage its version
 * names holds it at full size, or no version uses it any more.
 */
async function isSafeWithoutOldCopy(run: Run, due: Due): Promise<boolean> {
  if (due.version_storage_id === null) {
    return true;
  }
  const storage = await run.storages.byId(due.version_storage_id);
  return (await storage.head(due.object_key))?.size === due.size;
}

/**
 * The new copy is gone or damaged. When the old one is intact, the version
 * goes back to it, and the next run copies the file again.
 */
async function goBackToOldCopy(
  run: Run,
  old: StorageAdapter,
  due: Due,
): Promise<void> {
  const intact = (await old.head(due.object_key))?.size === due.size;
  console.error(
    `move: a moved file is missing from its bucket (old copy ${intact ? "kept in use" : "also damaged"})`,
  );
  run.result.failed += 1;
  if (!intact) {
    await run.write(
      run.db
        .prepare(
          `UPDATE object_deletions SET attempts = attempts + 1, last_error = 'MissingCopy'
           WHERE storage_id = ?1 AND object_key = ?2 AND ${LEASE_GUARD("?3")}`,
        )
        .bind(due.storage_id, due.object_key, run.holder),
    );
    return;
  }
  await run.write(
    run.db
      .prepare(
        `UPDATE versions SET storage_id = ?2
         WHERE id = ?1 AND storage_id = ?3 AND ${LEASE_GUARD("?4")}`,
      )
      .bind(due.version_id, due.storage_id, due.version_storage_id, run.holder),
    run.db
      .prepare(
        `DELETE FROM object_deletions
         WHERE storage_id = ?1 AND object_key = ?2 AND moved = 1
           AND EXISTS (SELECT 1 FROM versions WHERE id = ?3 AND storage_id = ?1)
           AND ${LEASE_GUARD("?4")}`,
      )
      .bind(due.storage_id, due.object_key, due.version_id, run.holder),
  );
}

/** Deletes objects. A bucket the owner has already deleted holds none. */
async function deleteAll(old: StorageAdapter, keys: string[]): Promise<void> {
  try {
    await old.delete(keys);
  } catch (error) {
    if (!(error instanceof S3Error && error.code === "NoSuchBucket")) {
      throw error;
    }
  }
}

/**
 * Deletes one batch of old copies. The caller has checked that they are due.
 * Each file is looked up in its new bucket first: a bucket emptied since the
 * copy must not cost the family the only copy left.
 */
async function purgeOldCopies(run: Run): Promise<void> {
  if (!run.take(1, 4)) {
    return;
  }
  // The version check is a second lock: never delete what a file still uses.
  const found = await allRows(
    DueRow,
    run.db
      .prepare(
        `SELECT d.storage_id, d.object_key, v.id AS version_id,
           v.storage_id AS version_storage_id, v.size
         FROM object_deletions d LEFT JOIN versions v ON v.object_key = d.object_key
         WHERE d.moved = 1 AND (v.id IS NULL OR v.storage_id <> d.storage_id)
         ORDER BY d.attempts, d.storage_id LIMIT ?1`,
      )
      .bind(PURGE_BATCH),
  );
  const storageId = found[0]?.storage_id;
  if (storageId === undefined) {
    return;
  }
  const due = found.filter((row) => row.storage_id === storageId);
  let keys = due.map((row) => row.object_key);
  const matching = `storage_id = ?1 AND moved = 1
    AND object_key IN (SELECT value FROM json_each(?2)) AND ${LEASE_GUARD("?3")}`;
  try {
    const old = await run.storages.byId(storageId);
    const safe: string[] = [];
    for (const row of due) {
      const target = row.version_storage_id;
      if (target !== null && !run.take(cost(target), 0)) {
        break;
      }
      if (await isSafeWithoutOldCopy(run, row)) {
        safe.push(row.object_key);
      } else if (run.take(cost(storageId), 1)) {
        await goBackToOldCopy(run, old, row);
      }
    }
    if (safe.length === 0) {
      return;
    }
    keys = safe;
    // Last look at the lease before something that cannot be undone.
    await run.write();
    await deleteAll(old, keys);
  } catch (error) {
    if (error instanceof LeaseLostError) {
      throw error;
    }
    const name = error instanceof Error ? error.name : "unknown";
    console.error(`move: deleting old copies failed (${name})`);
    await run.write(
      run.db
        .prepare(
          `UPDATE object_deletions SET attempts = attempts + 1, last_error = ?4
           WHERE ${matching}`,
        )
        .bind(storageId, JSON.stringify(keys), run.holder, name),
    );
    return;
  }
  await run.write(
    run.db
      .prepare(`DELETE FROM object_deletions WHERE ${matching}`)
      .bind(storageId, JSON.stringify(keys), run.holder),
  );
  run.result.purged = keys.length;
}

/** Forgets the settings, and so the keys, of storages that nothing uses any more. */
async function retireStorages(run: Run): Promise<void> {
  await run.write(
    run.db
      .prepare(
        `DELETE FROM storage_settings AS s
         WHERE s.is_active = 0 AND s.updated_at <= ?1 AND ${LEASE_GUARD("?2")}
           AND NOT EXISTS (SELECT 1 FROM versions WHERE storage_id = s.id)
           AND NOT EXISTS (SELECT 1 FROM object_deletions WHERE storage_id = s.id)
           AND NOT EXISTS (SELECT 1 FROM storage_copies WHERE target_id = s.id)
           AND NOT EXISTS (SELECT 1 FROM upload_sessions
             WHERE storage_id = s.id AND status = 'active')`,
      )
      .bind(run.clock() - RETIRE_AFTER_MS, run.holder),
  );
}

const PendingRow = z.object({
  to_move: z.number(),
  copies: z.number(),
  last_moved: z.number().nullable(),
});

/** What is left to do. Every part of the query is one index lookup. */
async function pending(
  db: Db,
  ids: StorageIds,
): Promise<z.infer<typeof PendingRow>> {
  const row = await firstRow(
    PendingRow,
    db
      .prepare(
        `SELECT EXISTS (SELECT 1 FROM versions
             WHERE storage_id IN (SELECT value FROM json_each(?1))) AS to_move,
           EXISTS (SELECT 1 FROM storage_copies) AS copies,
           (SELECT max(queued_at) FROM object_deletions WHERE moved = 1) AS last_moved`,
      )
      .bind(JSON.stringify(ids.others)),
  );
  return row ?? { to_move: 0, copies: 0, last_moved: null };
}

/**
 * When the old copies may go: {@link KEEP_OLD_COPIES_MS} after the last file
 * was copied, and only once no file is left to move.
 */
function purgeDue(
  state: z.infer<typeof PendingRow>,
  now: number,
): state is z.infer<typeof PendingRow> & { last_moved: number } {
  return (
    state.to_move === 0 &&
    state.last_moved !== null &&
    state.last_moved + KEEP_OLD_COPIES_MS <= now
  );
}

/** One run of the move job. Does nothing for a family that only ever used R2. */
export async function runStorageMove(
  db: Db,
  storages: StorageProvider,
  options: MoveOptions = {},
): Promise<MoveResult> {
  const run = new Run(
    db,
    storages,
    options.clock ?? Date.now,
    options.partSize ?? COPY_PART_SIZE,
  );
  const ids = await storageIds(db);
  if (ids.active === R2_STORAGE_ID && ids.others.length === 0) {
    return run.result;
  }
  const state = await pending(db, ids);
  const due = purgeDue(state, run.clock());
  // The active storage and R2 are always known; more means one may be retired.
  const retire =
    ids.others.length > (ids.active === R2_STORAGE_ID ? 0 : 1) &&
    state.to_move === 0;
  if (state.to_move === 0 && state.copies === 0 && !due && !retire) {
    return run.result;
  }
  if (!(await acquireLease(run))) {
    return run.result;
  }
  try {
    if (state.copies === 1) {
      await dropStaleCopies(run, ids.active);
    }
    if (state.to_move === 1) {
      for (const source of ids.others) {
        if (!(await moveFrom(run, source, ids.active))) {
          break;
        }
      }
    } else if (due) {
      // Read again under the lease: the owner may have switched meanwhile.
      const now = await storageIds(db);
      if (purgeDue(await pending(db, now), run.clock())) {
        await purgeOldCopies(run);
      }
    }
    if (retire) {
      await retireStorages(run);
    }
  } catch (error) {
    if (!(error instanceof LeaseLostError)) {
      throw error;
    }
    console.warn("move: another run took over");
    return run.result;
  } finally {
    await db
      .prepare(
        `DELETE FROM job_leases WHERE name = '${LEASE_NAME}' AND holder = ?1`,
      )
      .bind(run.holder)
      .run();
  }
  const { moved, parts, failed, purged } = run.result;
  if (moved + parts + failed + purged > 0) {
    console.log(
      `move: ${String(moved)} moved, ${String(parts)} part(s), ${String(failed)} failed, ${String(purged)} old copies deleted`,
    );
  }
  return run.result;
}
