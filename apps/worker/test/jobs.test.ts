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
import worker from "../src/index";
import {
  expireUploads,
  isMissingUpload,
  processObjectDeletions,
} from "../src/jobs";
import { r2Storage, type StorageAdapter } from "../src/storage";
import { UPLOAD_TTL_MS } from "../src/uploads";
import {
  api,
  clearBucket,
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

    expect(await expireUploads(env.DB, storage, Date.now())).toEqual({
      expired: 0,
      abortFailures: 0,
    });
    expect(await statusOf(session.id)).toBe("active");

    expect(await expireUploads(env.DB, storage, later())).toEqual({
      expired: 1,
      abortFailures: 0,
    });
    expect(await statusOf(session.id)).toBe("expired");
    expect(aborts).toEqual([`files/${session.fileId}`]);
    expect(await queued()).toEqual([]);
    // Nothing left to do on the next run.
    expect((await expireUploads(env.DB, storage, later())).expired).toBe(0);
  });

  it("expires a one-part upload and queues its object, which the outbox deletes", async () => {
    const stored = await startUpload(3);
    await sendPart(stored, 1, Uint8Array.of(1, 2, 3));
    const unsent = await startUpload(4);
    const { storage, aborts } = countingStorage();

    expect((await expireUploads(env.DB, storage, later())).expired).toBe(2);
    expect(aborts).toEqual([]);
    expect(await statusOf(unsent.id)).toBe("expired");
    expect(await queued()).toEqual([
      { object_key: `files/${stored.fileId}`, attempts: 0, last_error: null },
    ]);
    expect(await env.BUCKET.head(`files/${stored.fileId}`)).not.toBeNull();

    expect(await processObjectDeletions(env.DB, storage, later())).toEqual({
      deleted: 1,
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
    expect(await expireUploads(env.DB, storage, later())).toEqual({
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
    expect(await processObjectDeletions(env.DB, failing, Date.now())).toEqual({
      deleted: 0,
      failed: 1,
    });
    expect(await processObjectDeletions(env.DB, failing, Date.now())).toEqual({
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
      await processObjectDeletions(env.DB, r2Storage(env.BUCKET), Date.now()),
    ).toEqual({ deleted: 1, failed: 0 });
    expect(await env.BUCKET.head("files/orphan")).toBeNull();
    expect(await queued()).toEqual([]);
  });

  it("does nothing on an empty queue", async () => {
    expect(
      await processObjectDeletions(env.DB, r2Storage(env.BUCKET), Date.now()),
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
