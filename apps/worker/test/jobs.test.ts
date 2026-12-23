/**
 * The hourly jobs: expiring stale upload sessions and the object deletion
 * outbox, with injected storage and clock, plus the scheduled handler.
 */
import { MIN_PART_SIZE, UploadSession } from "@cheaperdrive/api";
import {
  createExecutionContext,
  createScheduledController,
  waitOnExecutionContext,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createApp } from "../src/app";
import type { Db } from "../src/db";
import worker from "../src/index";
import {
  EXPIRE_BATCH,
  expireUploads,
  HOURLY_CALL_BUDGET,
  isMissingUpload,
  processObjectDeletions,
  runHourlyJobs,
} from "../src/jobs";
import { r2Storage, type StorageAdapter } from "../src/storage";
import { queueLateObjectStatement, UPLOAD_TTL_MS } from "../src/uploads";
import {
  api,
  clearBucket,
  only,
  resetUsers,
  rows,
  signIn,
  type TestUser,
} from "./helpers";

const app = createApp();
let alex: TestUser;

async function startUpload(size: number): Promise<UploadSession> {
  const response = await api(app, alex, "POST", "/api/uploads", {
    json: { folderId: alex.homeId, name: `f${String(size)}.bin`, size },
  });
  expect(response.status).toBe(201);
  return UploadSession.parse(await response.json());
}

async function sendPart(
  session: UploadSession,
  partNumber: number,
  bytes: Uint8Array,
): Promise<void> {
  const response = await api(
    app,
    alex,
    "PUT",
    `/api/uploads/${session.id}/parts/${String(partNumber)}`,
    { body: bytes, headers: { "Content-Length": String(bytes.length) } },
  );
  expect(response.status).toBe(200);
}

const Status = z.object({ status: z.string() });
async function statusOf(sessionId: string): Promise<string | undefined> {
  const [row] = await rows(
    Status,
    "SELECT status FROM upload_sessions WHERE id = ?1",
    sessionId,
  );
  return row?.status;
}

const Queued = z.object({
  object_key: z.string(),
  attempts: z.number(),
  last_error: z.string().nullable(),
});
async function queued(): Promise<z.infer<typeof Queued>[]> {
  return rows(
    Queued,
    "SELECT object_key, attempts, last_error FROM object_deletions ORDER BY object_key",
  );
}

/** Real R2 storage that counts aborts. */
function countingStorage(): { storage: StorageAdapter; aborts: string[] } {
  const real = r2Storage(env.BUCKET);
  const aborts: string[] = [];
  return {
    aborts,
    storage: {
      ...real,
      abortMultipart: (key, uploadId) => {
        aborts.push(key);
        return real.abortMultipart(key, uploadId);
      },
    },
  };
}

const later = () => Date.now() + UPLOAD_TTL_MS + 1;

beforeEach(async () => {
  await resetUsers();
  await clearBucket();
  alex = await signIn(app, "alex@example.com");
});

describe("expireUploads", () => {
  it("expires a multipart upload and aborts it", async () => {
    const session = await startUpload(MIN_PART_SIZE + 1);
    await sendPart(session, 2, Uint8Array.of(1));
    const { storage, aborts } = countingStorage();

    expect(await expireUploads(env.DB, only(storage), Date.now())).toEqual({
      expired: 0,
      abortFailures: 0,
    });
    expect(await statusOf(session.id)).toBe("active");

    expect(await expireUploads(env.DB, only(storage), later())).toEqual({
      expired: 1,
      abortFailures: 0,
    });
    expect(await statusOf(session.id)).toBe("expired");
    expect(aborts).toEqual([`files/${session.fileId}`]);
    // Queued too: a failed completion may have assembled the object already.
    expect(await queued()).toEqual([
      { object_key: `files/${session.fileId}`, attempts: 0, last_error: null },
    ]);
    // Nothing left to do on the next run.
    expect((await expireUploads(env.DB, only(storage), later())).expired).toBe(
      0,
    );
  });

  it("expires one-part uploads and queues their keys, which the outbox deletes", async () => {
    const stored = await startUpload(3);
    await sendPart(stored, 1, Uint8Array.of(1, 2, 3));
    const unsent = await startUpload(4);
    const { storage, aborts } = countingStorage();

    expect((await expireUploads(env.DB, only(storage), later())).expired).toBe(
      2,
    );
    expect(aborts).toEqual([]);
    expect(await statusOf(unsent.id)).toBe("expired");
    expect(await queued()).toEqual(
      [stored, unsent]
        .map((session) => ({
          object_key: `files/${session.fileId}`,
          attempts: 0,
          last_error: null,
        }))
        .sort((a, b) => (a.object_key < b.object_key ? -1 : 1)),
    );
    expect(await env.BUCKET.head(`files/${stored.fileId}`)).not.toBeNull();

    expect(
      await processObjectDeletions(env.DB, only(storage), later()),
    ).toEqual({
      deleted: 2,
      failed: 0,
    });
    expect(await env.BUCKET.head(`files/${stored.fileId}`)).toBeNull();
    expect(await queued()).toEqual([]);
  });

  it("continues when the backend says the upload is already gone", async () => {
    const session = await startUpload(MIN_PART_SIZE + 1);
    const warn = vi.spyOn(console, "warn");
    const storage: StorageAdapter = {
      ...r2Storage(env.BUCKET),
      abortMultipart: () =>
        Promise.reject(new Error("abortMultipartUpload: NoSuchUpload (10024)")),
    };
    expect(await expireUploads(env.DB, only(storage), later())).toEqual({
      expired: 1,
      abortFailures: 0,
    });
    expect(await statusOf(session.id)).toBe("expired");
    expect(warn.mock.calls.flat().join("\n")).toContain("already gone");
    warn.mockRestore();
  });

  it("recognises missing-upload errors", () => {
    expect(isMissingUpload(new Error("NoSuchUpload"))).toBe(true);
    expect(isMissingUpload(new Error("internal error (10001)"))).toBe(false);
  });
});

describe("processObjectDeletions", () => {
  it("counts a failed delete without names or secrets, then succeeds later", async () => {
    await env.BUCKET.put("files/orphan", "x");
    await env.DB.prepare(
      "INSERT INTO object_deletions (object_key, queued_at) VALUES ('files/orphan', 1)",
    ).run();
    const error = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const failing: StorageAdapter = {
      ...r2Storage(env.BUCKET),
      delete: () =>
        Promise.reject(
          new TypeError("secret-token-123 failed for vacation.jpg"),
        ),
    };
    expect(
      await processObjectDeletions(env.DB, only(failing), Date.now()),
    ).toEqual({
      deleted: 0,
      failed: 1,
    });
    expect(
      await processObjectDeletions(env.DB, only(failing), Date.now()),
    ).toEqual({
      deleted: 0,
      failed: 1,
    });
    const [row] = await queued();
    expect(row?.attempts).toBe(2);
    expect(row?.last_error).toBe("storage delete failed (TypeError)");
    const logged = error.mock.calls.flat().join("\n");
    expect(logged).not.toContain("secret-token-123");
    expect(logged).not.toContain("vacation");
    error.mockRestore();

    expect(
      await processObjectDeletions(
        env.DB,
        only(r2Storage(env.BUCKET)),
        Date.now(),
      ),
    ).toEqual({ deleted: 1, failed: 0 });
    expect(await env.BUCKET.head("files/orphan")).toBeNull();
    expect(await queued()).toEqual([]);
  });

  it("keeps a key that a late write re-queued while the delete ran", async () => {
    await env.BUCKET.put("files/late", "x");
    await env.DB.prepare(
      "INSERT INTO object_deletions (object_key, queued_at) VALUES ('files/late', 1)",
    ).run();
    const r2 = r2Storage(env.BUCKET);
    const racing: StorageAdapter = {
      ...r2,
      async delete(keys) {
        await r2.delete(keys);
        // A late one-part write lands after the delete.
        await env.BUCKET.put("files/late", "late bytes");
        await queueLateObjectStatement(
          env.DB,
          { object_key: "files/late", storage_id: "r2" },
          Date.now(),
        ).run();
      },
    };
    expect(
      await processObjectDeletions(env.DB, only(racing), Date.now()),
    ).toEqual({
      deleted: 1,
      failed: 0,
    });
    expect(await queued()).toEqual([
      { object_key: "files/late", attempts: 0, last_error: null },
    ]);
    expect(await processObjectDeletions(env.DB, only(r2), Date.now())).toEqual({
      deleted: 1,
      failed: 0,
    });
    expect(await env.BUCKET.head("files/late")).toBeNull();
    expect(await queued()).toEqual([]);
  });

  it("does nothing on an empty queue", async () => {
    expect(
      await processObjectDeletions(
        env.DB,
        only(r2Storage(env.BUCKET)),
        Date.now(),
      ),
    ).toEqual({ deleted: 0, failed: 0 });
  });
});

describe("scheduled handler", () => {
  it("runs the jobs on the hourly cron only", async () => {
    await env.BUCKET.put("files/queued", "x");
    await env.DB.prepare(
      "INSERT INTO object_deletions (object_key, queued_at) VALUES ('files/queued', 1)",
    ).run();
    const ctx = createExecutionContext();

    await worker.scheduled(
      createScheduledController({
        cron: "0 3 * * *",
        scheduledTime: Date.now(),
      }),
      env,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    expect(await queued()).toHaveLength(1);

    await worker.scheduled(
      createScheduledController({
        cron: "0 * * * *",
        scheduledTime: Date.now(),
      }),
      env,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    expect(await queued()).toEqual([]);
    expect(await env.BUCKET.head("files/queued")).toBeNull();
  });
});

/** `env.DB`, counting D1 subrequests: every batch, and every statement run outside one. */
function countingDb(): { db: Db; calls: () => number } {
  let prepared = 0;
  let batched = 0;
  let batches = 0;
  return {
    // The jobs run each prepared statement exactly once, alone or in a batch.
    calls: () => prepared - batched + batches,
    db: {
      prepare: (query) => {
        prepared += 1;
        return env.DB.prepare(query);
      },
      batch: (statements) => {
        batches += 1;
        batched += statements.length;
        return env.DB.batch(statements);
      },
    },
  };
}

/** Storage that only counts calls; aborts and deletes succeed. */
function fakeStorage(): {
  storage: StorageAdapter;
  calls: string[];
  deleted: string[];
} {
  const calls: string[] = [];
  const deleted: string[] = [];
  const unused = () => Promise.reject(new Error("not used by the jobs"));
  return {
    calls,
    deleted,
    storage: {
      get: unused,
      head: unused,
      put: unused,
      list: unused,
      createMultipart: unused,
      uploadPart: unused,
      completeMultipart: unused,
      abortMultipart: () => {
        calls.push("abort");
        return Promise.resolve();
      },
      delete: (keys) => {
        calls.push("delete");
        deleted.push(...keys);
        return Promise.resolve();
      },
    },
  };
}

describe("hourly subrequest budget", () => {
  it("stays within the budget with 60 expired multipart sessions and finishes them over later runs", async () => {
    const now = Date.now();
    await env.DB.prepare(
      `WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 60)
       INSERT INTO upload_sessions (id, user_id, quota_user_id, folder_id, file_id, is_new_file,
         version_id, name, mime_type, declared_size, part_size, part_count, object_key,
         backend_upload_id, status, created_at, updated_at, expires_at)
       SELECT 's' || i, ?1, ?1, ?2, 'f' || i, 1, 'v' || i, 'n' || i || '.bin',
         'application/octet-stream', 10485760, 5242880, 2, 'files/f' || i, 'u' || i,
         'active', ?3, ?3, ?3 + i
       FROM n`,
    )
      .bind(alex.id, alex.homeId, now - UPLOAD_TTL_MS)
      .run();
    expect(HOURLY_CALL_BUDGET).toBeLessThanOrEqual(25);

    const fake = fakeStorage();
    const perRun: { storage: number; d1: number }[] = [];
    for (let run = 0; run < 4; run += 1) {
      const counting = countingDb();
      const before = fake.calls.length;
      await runHourlyJobs(counting.db, only(fake.storage), now + 1);
      perRun.push({
        storage: fake.calls.length - before,
        d1: counting.calls(),
      });
    }

    for (const run of perRun) {
      expect(run.storage).toBeLessThanOrEqual(EXPIRE_BATCH + 1);
      expect(run.storage + run.d1).toBeLessThanOrEqual(HOURLY_CALL_BUDGET);
    }
    // 20 aborts and one delete call per run, then nothing left to do.
    expect(perRun.map((run) => run.storage)).toEqual([21, 21, 21, 0]);
    expect(perRun[3]?.d1).toBe(2);
    expect(fake.calls.filter((call) => call === "abort")).toHaveLength(60);
    expect(new Set(fake.deleted).size).toBe(60);
    expect(await queued()).toEqual([]);
    const active = await rows(
      Status,
      "SELECT status FROM upload_sessions WHERE status = 'active'",
    );
    expect(active).toEqual([]);
  });
});
