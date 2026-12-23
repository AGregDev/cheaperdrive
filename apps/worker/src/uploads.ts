/**
 * Upload sessions (ADR 0005, 0006, 0019; docs/architecture.md "Upload").
 *
 * A client starts a session, sends parts 1 to `partCount` with
 * `PUT /api/uploads/{id}/parts/{n}`, and completes it with the file's
 * BLAKE3. Part bodies stream from the request straight into storage; nothing
 * here reads or buffers them. A file of one part goes in with one `put` at
 * `files/<fileId>`; two or more parts use a multipart upload.
 *
 * Quotas are checked inside the SQL that writes: the session insert
 * reserves the declared size, and completion re-checks `bytes_used`.
 */
import {
  ConflictPolicy,
  DEFAULT_MIME_TYPE,
  FileEntry,
  MAX_FILE_SIZE,
  MAX_PARTS,
  MAX_PART_SIZE,
  MIN_PART_SIZE,
  UploadedPart,
  UploadSession,
  UploadStatus,
} from "@cheaperdrive/api";
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { z as zod } from "zod";
import { allRows, firstRow, isNameConflict, type Db } from "./db";
import { ApiError } from "./errors";
import { fileEntry } from "./folders";
import { nameKey } from "./names";
import {
  commonErrors,
  errorContent,
  userSecurity,
  type AppEnv,
  type RouteOptions,
} from "./routing";
import {
  BinarySchema,
  CompleteUploadRequestSchema,
  CreateUploadRequestSchema,
  FileEntrySchema,
  IdParamsSchema,
  UploadedPartSchema,
  UploadSessionSchema,
} from "./schemas";
import type { StorageAdapter, StoredPart } from "./storage";
import type { StorageProvider } from "./storages";
import { folderAccess, liveFolderSql, resolveName } from "./tree";
import { uuidv7 } from "./uuid";

/** A session expires this long after it starts, a day before R2's 7-day auto-abort. */
export const UPLOAD_TTL_MS = 6 * 24 * 60 * 60 * 1000;
/** Completion retries a lost name race this many times with `rename`. */
export const MAX_COMPLETE_ATTEMPTS = 5;

const MIB = 1024 * 1024;

/** How a file of `size` bytes is cut into parts. */
export interface PartPlan {
  partSize: number;
  partCount: number;
}

/**
 * The part plan for `size` bytes: the smallest whole number of MiB that
 * keeps the count at {@link MAX_PARTS} or fewer, at least
 * {@link MIN_PART_SIZE} and at most {@link MAX_PART_SIZE}. An empty file has
 * no parts.
 */
export function planParts(size: number): PartPlan {
  const needed = Math.ceil(size / MAX_PARTS / MIB) * MIB;
  const partSize = Math.min(MAX_PART_SIZE, Math.max(MIN_PART_SIZE, needed));
  return { partSize, partCount: size === 0 ? 0 : Math.ceil(size / partSize) };
}

/** The exact size part `partNumber` must have: `partSize`, except the last. */
export function expectedPartSize(
  size: number,
  plan: PartPlan,
  partNumber: number,
): number {
  return partNumber < plan.partCount
    ? plan.partSize
    : size - plan.partSize * (plan.partCount - 1);
}

const SessionRow = zod.object({
  id: zod.string(),
  user_id: zod.string(),
  quota_user_id: zod.string(),
  folder_id: zod.string(),
  file_id: zod.string(),
  version_id: zod.string(),
  name: zod.string(),
  mime_type: zod.string(),
  declared_size: zod.number(),
  part_size: zod.number(),
  part_count: zod.number(),
  object_key: zod.string(),
  backend_upload_id: zod.string().nullable(),
  status: UploadStatus,
  expires_at: zod.number(),
  storage_id: zod.string(),
});
/** An `upload_sessions` row as this module reads it. */
export type SessionRow = zod.infer<typeof SessionRow>;

const SESSION_COLUMNS = `id, user_id, quota_user_id, folder_id, file_id, version_id, name,
  mime_type, declared_size, part_size, part_count, object_key, backend_upload_id, status,
  expires_at, storage_id`;

const PartRow = zod.object({
  part_number: zod.number(),
  size: zod.number(),
  etag: zod.string(),
});

async function readSession(
  db: Db,
  sessionId: string,
): Promise<SessionRow | undefined> {
  return firstRow(
    SessionRow,
    db
      .prepare(`SELECT ${SESSION_COLUMNS} FROM upload_sessions WHERE id = ?1`)
      .bind(sessionId),
  );
}

/** The session when it belongs to `userId`; otherwise `not_found`. */
async function ownSession(
  db: Db,
  userId: string,
  sessionId: string,
): Promise<SessionRow> {
  const session = await readSession(db, sessionId);
  if (session?.user_id !== userId) {
    throw new ApiError("not_found");
  }
  return session;
}

/** The status a client sees: an active session past `expires_at` is `expired`. */
export function effectiveStatus(
  session: Pick<SessionRow, "status" | "expires_at">,
  now: number,
): UploadStatus {
  return session.status === "active" && session.expires_at <= now
    ? "expired"
    : session.status;
}

/** Throws `upload_not_active` unless the session is active and unexpired. */
function requireActive(session: SessionRow, now: number): void {
  if (effectiveStatus(session, now) !== "active") {
    throw new ApiError("upload_not_active");
  }
}

async function readParts(db: Db, sessionId: string) {
  return allRows(
    PartRow,
    db
      .prepare(
        `SELECT part_number, size, etag FROM upload_parts
         WHERE session_id = ?1 ORDER BY part_number`,
      )
      .bind(sessionId),
  );
}

function sessionBody(
  session: SessionRow,
  parts: readonly { part_number: number; size: number }[],
  now: number,
): UploadSession {
  return UploadSession.parse({
    id: session.id,
    fileId: session.file_id,
    folderId: session.folder_id,
    name: session.name,
    size: session.declared_size,
    partSize: session.part_size,
    partCount: session.part_count,
    status: effectiveStatus(session, now),
    expiresAt: session.expires_at,
    parts: parts.map((part) => ({
      partNumber: part.part_number,
      size: part.size,
    })),
  });
}

/** What {@link startUpload} needs from the request. */
export interface StartUploadInput {
  folderId: string;
  name: string;
  size: number;
  mimeType: string;
  onConflict: ConflictPolicy;
}

/**
 * Starts an upload session. The folder must be visible (`not_found`), the
 * size within {@link MAX_FILE_SIZE} (`file_too_large`), the name free or
 * renamed (`name_conflict`), and the declared size must fit the quota
 * together with the user's other active sessions (`quota_exceeded`).
 */
export async function startUpload(
  db: Db,
  storages: StorageProvider,
  userId: string,
  input: StartUploadInput,
  now: number = Date.now(),
): Promise<UploadSession> {
  if ((await folderAccess(db, userId, input.folderId)) === undefined) {
    throw new ApiError("not_found");
  }
  const requested = input.name.normalize("NFC");
  if (input.size > MAX_FILE_SIZE) {
    throw new ApiError("file_too_large");
  }
  const name = await resolveName(
    db,
    input.folderId,
    requested,
    input.onConflict,
  );
  if (name === undefined) {
    throw new ApiError("name_conflict");
  }
  const plan = planParts(input.size);
  // The session keeps this storage even if the owner switches meanwhile.
  const { id: storageId, adapter: storage } = await storages.active();
  const sessionId = uuidv7(now);
  const fileId = uuidv7(now);
  const versionId = uuidv7(now);
  const objectKey = `files/${fileId}`;
  const uploadId =
    plan.partCount >= 2 ? await storage.createMultipart(objectKey) : null;
  const expiresAt = now + UPLOAD_TTL_MS;

  let changes = 0;
  try {
    const result = await db
      .prepare(
        `INSERT INTO upload_sessions (id, user_id, quota_user_id, folder_id, file_id, is_new_file,
           version_id, name, mime_type, declared_size, part_size, part_count, object_key,
           backend_upload_id, status, created_at, updated_at, expires_at, storage_id)
         SELECT ?1, ?2, ?2, ?3, ?4, 1, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'active', ?13, ?13, ?14, ?15
         FROM users u
         WHERE u.id = ?2 AND (u.quota_bytes IS NULL OR u.bytes_used + ?8 + (
           SELECT ifnull(sum(declared_size), 0) FROM upload_sessions
           WHERE quota_user_id = ?2 AND status = 'active' AND expires_at > ?13
         ) <= u.quota_bytes)`,
      )
      .bind(
        sessionId,
        userId,
        input.folderId,
        fileId,
        versionId,
        name,
        input.mimeType,
        input.size,
        plan.partSize,
        plan.partCount,
        objectKey,
        uploadId,
        now,
        expiresAt,
        storageId,
      )
      .run();
    changes = result.meta.changes;
  } finally {
    if (changes !== 1 && uploadId !== null) {
      await abortQuietly(storage, objectKey, uploadId);
    }
  }
  if (changes !== 1) {
    throw new ApiError("quota_exceeded");
  }
  return UploadSession.parse({
    id: sessionId,
    fileId,
    folderId: input.folderId,
    name,
    size: input.size,
    partSize: plan.partSize,
    partCount: plan.partCount,
    status: "active",
    expiresAt,
    parts: [],
  });
}

/** Aborts a multipart upload; failures are logged without names, never thrown. */
export async function abortQuietly(
  storage: StorageAdapter,
  key: string,
  uploadId: string,
): Promise<void> {
  try {
    await storage.abortMultipart(key, uploadId);
  } catch (error) {
    // R2 aborts incomplete multipart uploads after 7 days anyway.
    console.warn(
      `uploads: multipart abort failed (${error instanceof Error ? error.name : "unknown"})`,
    );
  }
}

/** The session and its parts, for resuming. Expired sessions report `expired`. */
export async function getUpload(
  db: Db,
  userId: string,
  sessionId: string,
  now: number = Date.now(),
): Promise<UploadSession> {
  const session = await ownSession(db, userId, sessionId);
  return sessionBody(session, await readParts(db, sessionId), now);
}

/** What {@link putPart} needs from the request. */
export interface PutPartInput {
  partNumber: number;
  /** The raw `Content-Length` header, if any. */
  contentLength: string | undefined;
  /** The request body, passed on unread. */
  body: ReadableStream<Uint8Array> | null;
}

/**
 * Streams one part into storage and records it. A part of a multipart
 * upload sent again replaces the stored one; the part of a one-part upload,
 * once stored, is kept and returned as it is. Throws `not_found`,
 * `upload_not_active`, `invalid_request` (part number), `length_required`
 * or `part_size_mismatch`.
 */
export async function putPart(
  db: Db,
  storages: StorageProvider,
  userId: string,
  sessionId: string,
  input: PutPartInput,
  now: number = Date.now(),
): Promise<UploadedPart> {
  const session = await ownSession(db, userId, sessionId);
  requireActive(session, now);
  const plan = { partSize: session.part_size, partCount: session.part_count };
  const { partNumber } = input;
  if (partNumber < 1 || partNumber > plan.partCount) {
    throw new ApiError(
      "invalid_request",
      `Part numbers of this upload go from 1 to ${String(plan.partCount)}.`,
    );
  }
  if (input.contentLength === undefined) {
    throw new ApiError("length_required");
  }
  const expected = expectedPartSize(session.declared_size, plan, partNumber);
  if (
    !/^[0-9]+$/u.test(input.contentLength) ||
    Number(input.contentLength) !== expected ||
    input.body === null
  ) {
    throw new ApiError(
      "part_size_mismatch",
      `Part ${String(partNumber)} must be exactly ${String(expected)} bytes.`,
    );
  }
  if (session.backend_upload_id === null) {
    // A one-part upload writes straight to `files/<fileId>`, the key the
    // file keeps after completion. Once part 1 is stored it is never written
    // again: a slow re-send that ended after completion would replace the
    // live bytes behind the stored BLAKE3. A re-send gets the stored part,
    // its body unread, so client retries stay idempotent. Left open: two
    // first sends of part 1 at the same time with different bytes, where the
    // later write wins; that only affects the sender's own file.
    const [stored] = await readParts(db, sessionId);
    if (stored !== undefined) {
      return UploadedPart.parse({
        partNumber: stored.part_number,
        size: stored.size,
      });
    }
  }

  const storage = await storages.byId(session.storage_id);
  let etag: string;
  try {
    etag =
      session.backend_upload_id === null
        ? (await storage.put(session.object_key, input.body, expected)).etag
        : (
            await storage.uploadPart(
              session.object_key,
              session.backend_upload_id,
              partNumber,
              input.body,
              expected,
            )
          ).etag;
  } catch (error) {
    // A session cancelled meanwhile explains the failure; anything else is a 500.
    const current = await readSession(db, sessionId);
    if (current !== undefined && effectiveStatus(current, now) !== "active") {
      throw new ApiError("upload_not_active");
    }
    throw error;
  }

  const [stored] = await db.batch([
    db
      .prepare(
        `INSERT INTO upload_parts (session_id, part_number, size, etag, created_at)
         SELECT ?1, ?2, ?3, ?4, ?5
         WHERE EXISTS (SELECT 1 FROM upload_sessions WHERE id = ?1 AND status = 'active')
         ON CONFLICT (session_id, part_number)
         DO UPDATE SET size = excluded.size, etag = excluded.etag, created_at = excluded.created_at`,
      )
      .bind(sessionId, partNumber, expected, etag, now),
    db
      .prepare(
        `UPDATE upload_sessions SET updated_at = ?2 WHERE id = ?1 AND status = 'active'`,
      )
      .bind(sessionId, now),
  ]);
  if (stored?.meta.changes !== 1) {
    // Cancelled while the part was on its way. A one-part upload just wrote
    // the whole object, which nothing will ever point at: queue it.
    if (session.backend_upload_id === null) {
      await queueLateObjectStatement(db, session, now).run();
    }
    throw new ApiError("upload_not_active");
  }
  return UploadedPart.parse({ partNumber, size: expected });
}

/** Turns the stored parts into the final object at `object_key`. */
async function assembleObject(
  storage: StorageAdapter,
  session: SessionRow,
  parts: readonly zod.infer<typeof PartRow>[],
): Promise<void> {
  if (session.part_count === 0) {
    await storage.put(session.object_key, null, 0);
    return;
  }
  if (session.backend_upload_id === null) {
    // One part: `put` already stored the whole object.
    return;
  }
  const stored: StoredPart[] = parts.map((part) => ({
    partNumber: part.part_number,
    etag: part.etag,
  }));
  try {
    await storage.completeMultipart(
      session.object_key,
      session.backend_upload_id,
      stored,
    );
  } catch (error) {
    // A concurrent completion may have finished the upload already.
    const head = await storage.head(session.object_key);
    if (head?.size !== session.declared_size) {
      throw error;
    }
  }
}

/**
 * Completes a session: checks every part, pre-checks the name and the quota,
 * assembles the object, then writes the file, its first version,
 * `bytes_used`, a `file.upload` event and the session's `completed` status
 * in one batch guarded by the quota. A lost name race is retried up to
 * {@link MAX_COMPLETE_ATTEMPTS} times with `rename`. When the session was
 * cancelled or expired meanwhile, the object key is queued for deletion and
 * `upload_not_active` thrown.
 */
export async function completeUpload(
  db: Db,
  storages: StorageProvider,
  userId: string,
  sessionId: string,
  input: { blake3: string; onConflict: ConflictPolicy },
  now: number = Date.now(),
): Promise<FileEntry> {
  const session = await ownSession(db, userId, sessionId);
  requireActive(session, now);
  if ((await folderAccess(db, userId, session.folder_id)) === undefined) {
    throw new ApiError("not_found");
  }
  const plan = { partSize: session.part_size, partCount: session.part_count };
  const parts = await readParts(db, sessionId);
  const complete =
    parts.length === plan.partCount &&
    parts.every(
      (part, index) =>
        part.part_number === index + 1 &&
        part.size ===
          expectedPartSize(session.declared_size, plan, part.part_number),
    );
  if (!complete) {
    throw new ApiError("upload_incomplete");
  }

  // Cheap pre-checks, so the common conflict and over-quota cases fail
  // before anything is assembled. The completion batch stays the real check.
  let name = await resolveName(
    db,
    session.folder_id,
    session.name,
    input.onConflict,
  );
  if (name === undefined) {
    throw new ApiError("name_conflict");
  }
  if (!(await quotaFits(db, session))) {
    throw new ApiError("quota_exceeded");
  }

  try {
    await assembleObject(
      await storages.byId(session.storage_id),
      session,
      parts,
    );
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await commitFile(db, session, name, input.blake3, now);
      } catch (error) {
        if (!isNameConflict(error)) {
          throw error;
        }
        if (input.onConflict === "fail" || attempt >= MAX_COMPLETE_ATTEMPTS) {
          throw new ApiError("name_conflict");
        }
        console.warn(
          `uploads: completion attempt ${String(attempt)} lost a name race, retrying`,
        );
      }
      name = await resolveName(
        db,
        session.folder_id,
        session.name,
        input.onConflict,
      );
      if (name === undefined) {
        throw new ApiError("name_conflict");
      }
    }
  } catch (error) {
    if (!(error instanceof ApiError) || error.code === "upload_not_active") {
      // Cancelled or expired meanwhile: the object may be assembled already,
      // and no version will ever point at it.
      const current = await readSession(db, sessionId);
      if (current === undefined || effectiveStatus(current, now) !== "active") {
        await queueLateObjectStatement(db, session, now).run();
        throw new ApiError("upload_not_active");
      }
    }
    throw error;
  }
}

const QuotaRow = zod.object({
  quota_bytes: zod.number().nullable(),
  bytes_used: zod.number(),
});

/** True when the session's file fits the quota of the user it counts for. */
async function quotaFits(db: Db, session: SessionRow): Promise<boolean> {
  const user = await firstRow(
    QuotaRow,
    db
      .prepare("SELECT quota_bytes, bytes_used FROM users WHERE id = ?1")
      .bind(session.quota_user_id),
  );
  return (
    user !== undefined &&
    (user.quota_bytes === null ||
      user.bytes_used + session.declared_size <= user.quota_bytes)
  );
}

/**
 * The completion batch. Every statement after the first runs only when the
 * first inserted the file row, which happens only while the session is
 * active, its folder is not in the trash and the quota holds. The file comes before its version because
 * `files.current_version_id` is a deferred foreign key: a missing version
 * would fail the commit with an opaque error.
 */
async function commitFile(
  db: Db,
  session: SessionRow,
  name: string,
  blake3: string,
  now: number,
): Promise<FileEntry> {
  // The file row exists only if statement 1 of this batch inserted it.
  const guard = `s.id = ?1 AND s.status = 'active'
    AND EXISTS (SELECT 1 FROM files WHERE id = s.file_id)`;
  const [inserted] = await db.batch([
    db
      .prepare(
        `INSERT INTO files (id, folder_id, owner_id, name, name_key, mime_type, size, blake3,
           current_version_id, created_at, created_by, updated_at)
         SELECT s.file_id, s.folder_id, s.quota_user_id, ?2, ?3, s.mime_type, s.declared_size, ?4,
           s.version_id, ?5, s.user_id, ?5
         FROM upload_sessions s JOIN users u ON u.id = s.quota_user_id
         WHERE s.id = ?1 AND s.status = 'active' AND s.expires_at > ?5
           AND (u.quota_bytes IS NULL OR u.bytes_used + s.declared_size <= u.quota_bytes)
           AND ${liveFolderSql("s.folder_id")}
         RETURNING id`,
      )
      .bind(session.id, name, nameKey(name), blake3, now),
    db
      .prepare(
        `INSERT INTO versions (id, file_id, object_key, size, blake3, mime_type, created_at,
           created_by, storage_id)
         SELECT s.version_id, s.file_id, s.object_key, s.declared_size, ?2, s.mime_type, ?3,
           s.user_id, s.storage_id
         FROM upload_sessions s WHERE ${guard}`,
      )
      .bind(session.id, blake3, now),
    db
      .prepare(
        `UPDATE users SET bytes_used = bytes_used + (
           SELECT s.declared_size FROM upload_sessions s WHERE ${guard})
         WHERE id = ?2 AND EXISTS (SELECT 1 FROM upload_sessions s WHERE ${guard})`,
      )
      .bind(session.id, session.quota_user_id),
    // The event goes before the status change, which ends the guard.
    db
      .prepare(
        `INSERT INTO activity_events (id, at, actor_user_id, action, target_kind, target_id, details)
         SELECT ?2, ?3, s.user_id, 'file.upload', 'file', s.file_id,
           json_object('name', ?4, 'folderId', s.folder_id, 'size', s.declared_size,
             'versionId', s.version_id)
         FROM upload_sessions s WHERE ${guard}`,
      )
      .bind(session.id, uuidv7(now), now, name),
    db
      .prepare(
        `UPDATE upload_sessions AS s
         SET status = 'completed', blake3 = ?2, completed_at = ?3, updated_at = ?3
         WHERE ${guard}`,
      )
      .bind(session.id, blake3, now),
  ]);

  // RETURNING, because `meta.changes` also counts the FTS trigger's rows.
  if (inserted?.results.length !== 1) {
    const current = await readSession(db, session.id);
    if (current === undefined || effectiveStatus(current, now) !== "active") {
      throw new ApiError("upload_not_active");
    }
    // The session stays active either way: a restored folder or freed space
    // lets the client try again, else its expiry removes the object.
    if (
      (await folderAccess(db, session.user_id, session.folder_id)) === undefined
    ) {
      throw new ApiError("not_found");
    }
    throw new ApiError("quota_exceeded");
  }
  return fileEntry({
    id: session.file_id,
    folder_id: session.folder_id,
    name,
    size: session.declared_size,
    mime_type: session.mime_type,
    blake3,
    created_at: now,
    updated_at: now,
  });
}

/**
 * Cancels an active session. Its object key is queued in `object_deletions`
 * in the same batch, whatever the session stored: a one-part object, or one
 * assembled by a completion that then failed. The multipart upload is
 * aborted and the queued object deleted right away when possible.
 * Cancelling an aborted or expired session does nothing; a completed one
 * throws `upload_not_active`.
 */
export async function cancelUpload(
  db: Db,
  storages: StorageProvider,
  userId: string,
  sessionId: string,
  now: number = Date.now(),
): Promise<void> {
  const session = await ownSession(db, userId, sessionId);
  if (session.status === "completed") {
    throw new ApiError("upload_not_active");
  }
  if (session.status !== "active") {
    return;
  }
  const [updated, queued] = await db.batch([
    db
      .prepare(
        `UPDATE upload_sessions SET status = 'aborted', updated_at = ?2
         WHERE id = ?1 AND status = 'active'`,
      )
      .bind(sessionId, now),
    queueOrphanStatement(db, sessionId, now),
  ]);
  if (updated?.meta.changes !== 1) {
    const current = await readSession(db, sessionId);
    if (current?.status === "completed") {
      throw new ApiError("upload_not_active");
    }
    return;
  }
  let storage: StorageAdapter;
  try {
    storage = await storages.byId(session.storage_id);
  } catch (error) {
    // The session is cancelled either way; the hourly job retries the delete.
    console.warn(
      `uploads: storage not opened for a cancel (${error instanceof Error ? error.name : "unknown"})`,
    );
    return;
  }
  if (session.backend_upload_id !== null) {
    await abortQuietly(storage, session.object_key, session.backend_upload_id);
  }
  if (queued?.meta.changes === 1) {
    await deleteQueuedNow(db, storage, session, now);
  }
}

/**
 * Queues the object key of a session that is being cancelled, unless a
 * version uses the key (the session completed after all). Whatever the
 * session stored goes: a one-part object, or an object that a completion
 * assembled before it failed. Deleting a missing key is fine. Put it in the
 * batch that changes the session's status; the hourly expiry does the same
 * for many sessions at once.
 */
function queueOrphanStatement(
  db: Db,
  sessionId: string,
  now: number,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO object_deletions (storage_id, object_key, queued_at)
       SELECT s.storage_id, s.object_key, ?2 FROM upload_sessions s
       WHERE s.id = ?1
         AND NOT EXISTS (SELECT 1 FROM versions WHERE object_key = s.object_key)
       ON CONFLICT (storage_id, object_key) DO NOTHING`,
    )
    .bind(sessionId, now);
}

/**
 * Queues the session's key after a write that landed once its session was no longer
 * active (a late one-part `put`, or an assembly whose completion then
 * failed), unless a version uses the key. A row already queued gets its
 * `queued_at` raised by one: a delete in flight removes only the row with
 * the `queued_at` it read, so this row stays and a later run deletes the
 * late bytes too.
 */
export function queueLateObjectStatement(
  db: Db,
  session: Pick<SessionRow, "object_key" | "storage_id">,
  now: number,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO object_deletions (object_key, queued_at, storage_id)
       SELECT ?1, ?2, ?3 WHERE NOT EXISTS (SELECT 1 FROM versions WHERE object_key = ?1)
       ON CONFLICT (storage_id, object_key)
       DO UPDATE SET queued_at = object_deletions.queued_at + 1`,
    )
    .bind(session.object_key, now, session.storage_id);
}

/**
 * Deletes an object this request queued at `queuedAt`. The queue row goes
 * only while no late write has re-queued the key; on failure the hourly job
 * retries it.
 */
async function deleteQueuedNow(
  db: Db,
  storage: StorageAdapter,
  session: SessionRow,
  queuedAt: number,
): Promise<void> {
  try {
    await storage.delete([session.object_key]);
    await db
      .prepare(
        `DELETE FROM object_deletions
         WHERE storage_id = ?3 AND object_key = ?1 AND queued_at = ?2`,
      )
      .bind(session.object_key, queuedAt, session.storage_id)
      .run();
  } catch (error) {
    console.warn(
      `uploads: immediate object delete failed, left queued (${error instanceof Error ? error.name : "unknown"})`,
    );
  }
}

const PartParamsSchema = z.object({
  id: z.uuid().openapi({ param: { name: "id", in: "path" } }),
  partNumber: z
    .string()
    .regex(/^[0-9]{1,5}$/u)
    .openapi({
      param: { name: "partNumber", in: "path" },
      description: "From 1 to the session's `partCount`.",
    }),
});

const createUploadRoute = createRoute({
  method: "post",
  path: "/api/uploads",
  summary: "Start an upload",
  description:
    "Starts an upload session for one new file and reserves its size against the quota. Send parts 1 to `partCount`, then complete. Sessions expire after 6 days.",
  security: userSecurity,
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: CreateUploadRequestSchema } },
    },
  },
  responses: {
    201: {
      description: "The new session.",
      content: { "application/json": { schema: UploadSessionSchema } },
    },
    400: errorContent(
      "`invalid_name`: the name breaks a name rule; `invalid_request`: anything else in the body is invalid.",
    ),
    404: errorContent(
      "`not_found`: no such live folder, or one this user may not see.",
    ),
    409: errorContent(
      "`name_conflict`: the name is taken and `onConflict` is `fail`.",
    ),
    413: errorContent(
      "`file_too_large`: above the largest file size; `quota_exceeded`: the file would go over the quota.",
    ),
    ...commonErrors(true),
  },
});

const getUploadRoute = createRoute({
  method: "get",
  path: "/api/uploads/{id}",
  summary: "Read an upload session",
  description:
    "The session and the parts stored so far, to resume an upload. Only the user who started it sees it.",
  security: userSecurity,
  request: { params: IdParamsSchema },
  responses: {
    200: {
      description: "The session.",
      content: { "application/json": { schema: UploadSessionSchema } },
    },
    400: errorContent("`invalid_request`: a malformed session id."),
    404: errorContent(
      "`not_found`: no such session, or another user's session.",
    ),
    ...commonErrors(false),
  },
});

const putPartRoute = createRoute({
  method: "put",
  path: "/api/uploads/{id}/parts/{partNumber}",
  summary: "Upload one part",
  description:
    "Streams one part into storage. Every part is `partSize` bytes except the last, which holds the rest. Sending a part again replaces it. `Content-Length` is required.",
  security: userSecurity,
  request: {
    params: PartParamsSchema,
    body: {
      required: true,
      content: { "application/octet-stream": { schema: BinarySchema } },
    },
  },
  responses: {
    200: {
      description: "The part is stored.",
      content: { "application/json": { schema: UploadedPartSchema } },
    },
    400: errorContent(
      "`part_size_mismatch`: `Content-Length` is not this part's size; `invalid_request`: a malformed id or a part number outside 1 to `partCount`.",
    ),
    404: errorContent(
      "`not_found`: no such session, or another user's session.",
    ),
    409: errorContent(
      "`upload_not_active`: the session is completed, cancelled or expired.",
    ),
    411: errorContent("`length_required`: no `Content-Length`."),
    ...commonErrors(true),
  },
});

const completeUploadRoute = createRoute({
  method: "post",
  path: "/api/uploads/{id}/complete",
  summary: "Complete an upload",
  description:
    "Assembles the parts and creates the file with the client's BLAKE3 hash. On `name_conflict` the session stays active: retry with `rename` or cancel.",
  security: userSecurity,
  request: {
    params: IdParamsSchema,
    body: {
      required: true,
      content: { "application/json": { schema: CompleteUploadRequestSchema } },
    },
  },
  responses: {
    201: {
      description: "The new file.",
      content: { "application/json": { schema: FileEntrySchema } },
    },
    400: errorContent("`invalid_request`: a malformed id or body."),
    404: errorContent(
      "`not_found`: no such session, another user's session, or its folder is gone.",
    ),
    409: errorContent(
      "`upload_not_active`: completed, cancelled or expired; `upload_incomplete`: a part is missing; `name_conflict`: the name is taken and `onConflict` is `fail`.",
    ),
    413: errorContent(
      "`quota_exceeded`: the file would go over the quota; the session stays active.",
    ),
    ...commonErrors(true),
  },
});

const cancelUploadRoute = createRoute({
  method: "delete",
  path: "/api/uploads/{id}",
  summary: "Cancel an upload",
  description:
    "Cancels an active session and frees its parts. Cancelling a cancelled or expired session also answers 204.",
  security: userSecurity,
  request: { params: IdParamsSchema },
  responses: {
    204: { description: "The session is cancelled." },
    400: errorContent("`invalid_request`: a malformed session id."),
    404: errorContent(
      "`not_found`: no such session, or another user's session.",
    ),
    409: errorContent("`upload_not_active`: the session is completed."),
    ...commonErrors(true),
  },
});

/** Adds the upload routes to `app`. */
export function registerUploadRoutes(
  app: OpenAPIHono<AppEnv>,
  options: RouteOptions,
): void {
  app.openapi(createUploadRoute, async (c) => {
    const body = c.req.valid("json");
    const session = await startUpload(
      c.env.DB,
      options.storage(c.env),
      c.get("user").id,
      {
        folderId: body.folderId,
        name: body.name,
        size: body.size,
        mimeType: body.mimeType ?? DEFAULT_MIME_TYPE,
        onConflict: body.onConflict ?? "fail",
      },
    );
    return c.json(session, 201);
  });

  app.openapi(getUploadRoute, async (c) => {
    const { id } = c.req.valid("param");
    return c.json(await getUpload(c.env.DB, c.get("user").id, id), 200);
  });

  app.openapi(putPartRoute, async (c) => {
    const { id, partNumber } = c.req.valid("param");
    const part = await putPart(
      c.env.DB,
      options.storage(c.env),
      c.get("user").id,
      id,
      {
        partNumber: Number(partNumber),
        contentLength: c.req.header("Content-Length"),
        body: c.req.raw.body,
      },
    );
    return c.json(part, 200);
  });

  app.openapi(completeUploadRoute, async (c) => {
    const { id } = c.req.valid("param");
    const body = c.req.valid("json");
    const file = await completeUpload(
      c.env.DB,
      options.storage(c.env),
      c.get("user").id,
      id,
      { blake3: body.blake3, onConflict: body.onConflict ?? "fail" },
    );
    return c.json(file, 201);
  });

  app.openapi(cancelUploadRoute, async (c) => {
    const { id } = c.req.valid("param");
    await cancelUpload(c.env.DB, options.storage(c.env), c.get("user").id, id);
    return c.body(null, 204);
  });
}
