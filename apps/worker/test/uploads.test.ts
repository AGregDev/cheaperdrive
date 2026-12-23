/**
 * Upload sessions end to end: start, parts, resume, completion, quotas,
 * names, cancellation and streaming, with real local D1 and R2.
 */
import {
  CreatedFolder,
  ErrorBody,
  FileEntry,
  MAX_FILE_SIZE,
  MAX_PARTS,
  MAX_PART_SIZE,
  MIN_PART_SIZE,
  UploadedPart,
  UploadSession,
  type ConflictPolicy,
  type ErrorCode,
} from "@cheaperdrive/api";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createApp } from "../src/app";
import type { Db } from "../src/db";
import { runHourlyJobs } from "../src/jobs";
import { utf8Length } from "../src/names";
import { r2Storage, type StorageAdapter } from "../src/storage";
import { MAX_RENAME_CANDIDATES } from "../src/tree";
import {
  completeUpload,
  expectedPartSize,
  planParts,
  queueLateObjectStatement,
} from "../src/uploads";
import { uuidv7 } from "../src/uuid";
import {
  api,
  clearBucket,
  only,
  racing,
  resetUsers,
  rows,
  signIn,
  type TestUser,
} from "./helpers";

const BLAKE3 = "ab".repeat(32);
const MIB = 1024 * 1024;

/** Storage that records the multipart calls it passes on to the bucket. */
function spyStorage(): { storage: StorageAdapter; calls: string[] } {
  const real = r2Storage(env.BUCKET);
  const calls: string[] = [];
  return {
    calls,
    storage: {
      ...real,
      createMultipart: (key) => {
        calls.push("create");
        return real.createMultipart(key);
      },
      abortMultipart: (key, uploadId) => {
        calls.push("abort");
        return real.abortMultipart(key, uploadId);
      },
    },
  };
}

/** The app on one storage backend. */
function appWith(options: { storage: () => StorageAdapter }) {
  return createApp({ storage: () => only(options.storage()) });
}

let spy = spyStorage();
let app = appWith({ storage: () => spy.storage });
let alex: TestUser;

async function expectError(
  response: Response,
  status: number,
  code: ErrorCode,
): Promise<void> {
  expect(response.status).toBe(status);
  expect(ErrorBody.parse(await response.json()).error.code).toBe(code);
}

interface StartOptions {
  folderId?: string;
  mimeType?: string;
  onConflict?: ConflictPolicy;
}

function start(
  user: TestUser,
  name: string,
  size: number,
  options: StartOptions = {},
): Promise<Response> {
  return api(app, user, "POST", "/api/uploads", {
    json: {
      folderId: options.folderId ?? user.homeId,
      name,
      size,
      mimeType: options.mimeType,
      onConflict: options.onConflict,
    },
  });
}

async function started(
  user: TestUser,
  name: string,
  size: number,
  options: StartOptions = {},
): Promise<UploadSession> {
  const response = await start(user, name, size, options);
  expect(response.status).toBe(201);
  return UploadSession.parse(await response.json());
}

function sendPart(
  user: TestUser,
  sessionId: string,
  partNumber: number | string,
  bytes: Uint8Array,
  contentLength = String(bytes.length),
): Promise<Response> {
  return api(
    app,
    user,
    "PUT",
    `/api/uploads/${sessionId}/parts/${String(partNumber)}`,
    {
      body: bytes,
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Length": contentLength,
      },
    },
  );
}

function complete(
  user: TestUser,
  sessionId: string,
  onConflict?: ConflictPolicy,
): Promise<Response> {
  return api(app, user, "POST", `/api/uploads/${sessionId}/complete`, {
    json: { blake3: BLAKE3, onConflict },
  });
}

/** Bytes 0, 1, 2... (mod 251, so parts do not repeat). */
function pattern(size: number, seed = 0): Uint8Array {
  const bytes = new Uint8Array(size);
  for (let index = 0; index < size; index += 1) {
    bytes[index] = (index + seed) % 251;
  }
  return bytes;
}

/** Byte-wise equality without building a large diff. */
function sameBytes(a: Uint8Array | undefined, b: Uint8Array): boolean {
  if (a?.length !== b.length) {
    return false;
  }
  return a.every((byte, index) => byte === b[index]);
}

/** Multi-part tests move 8 MiB through workerd; allow them more time. */
const SLOW = { timeout: 60_000 };

/** Sends every part of `bytes` for `session`. */
async function sendAll(
  user: TestUser,
  session: UploadSession,
  bytes: Uint8Array,
): Promise<void> {
  for (let part = 1; part <= session.partCount; part += 1) {
    const offset = (part - 1) * session.partSize;
    const length = expectedPartSize(session.size, session, part);
    const response = await sendPart(
      user,
      session.id,
      part,
      bytes.subarray(offset, offset + length),
    );
    expect(response.status).toBe(200);
    expect(UploadedPart.parse(await response.json())).toEqual({
      partNumber: part,
      size: length,
    });
  }
}

/** Uploads a whole file and returns its entry. */
async function upload(
  user: TestUser,
  name: string,
  bytes: Uint8Array,
  options: StartOptions = {},
): Promise<FileEntry> {
  const session = await started(user, name, bytes.length, options);
  await sendAll(user, session, bytes);
  const response = await complete(user, session.id, options.onConflict);
  expect(response.status).toBe(201);
  return FileEntry.parse(await response.json());
}

async function getSession(
  user: TestUser,
  sessionId: string,
): Promise<UploadSession> {
  const response = await api(app, user, "GET", `/api/uploads/${sessionId}`);
  expect(response.status).toBe(200);
  return UploadSession.parse(await response.json());
}

async function bucketBytes(key: string): Promise<Uint8Array | undefined> {
  const object = await env.BUCKET.get(key);
  return object === null
    ? undefined
    : new Uint8Array(await object.arrayBuffer());
}

const UserBytes = z.object({ bytes_used: z.number() });
async function bytesUsed(user: TestUser): Promise<number> {
  const [row] = await rows(
    UserBytes,
    "SELECT bytes_used FROM users WHERE id = ?1",
    user.id,
  );
  return row?.bytes_used ?? -1;
}

async function setQuota(user: TestUser, quota: number | null): Promise<void> {
  await env.DB.prepare("UPDATE users SET quota_bytes = ?2 WHERE id = ?1")
    .bind(user.id, quota)
    .run();
}

beforeEach(async () => {
  await resetUsers();
  await clearBucket();
  spy = spyStorage();
  app = appWith({ storage: () => spy.storage });
  alex = await signIn(app, "alex@example.com");
});

describe("part plan", () => {
  it("uses the smallest whole MiB within the part limits", () => {
    expect(planParts(0)).toEqual({ partSize: MIN_PART_SIZE, partCount: 0 });
    expect(planParts(1)).toEqual({ partSize: MIN_PART_SIZE, partCount: 1 });
    expect(planParts(MIN_PART_SIZE)).toEqual({
      partSize: MIN_PART_SIZE,
      partCount: 1,
    });
    expect(planParts(MIN_PART_SIZE + 1)).toEqual({
      partSize: MIN_PART_SIZE,
      partCount: 2,
    });
    // 100 GiB needs 11 MiB parts to stay within 10,000.
    const big = planParts(100 * 1024 * MIB);
    expect(big.partSize).toBe(11 * MIB);
    expect(big.partCount).toBeLessThanOrEqual(MAX_PARTS);
    expect(planParts(MAX_FILE_SIZE)).toEqual({
      partSize: MAX_PART_SIZE,
      partCount: MAX_PARTS,
    });
  });
});

describe("POST /api/uploads", () => {
  it("starts a session for an empty file and completes it without parts", async () => {
    const session = await started(alex, "empty.txt", 0);
    expect(session).toMatchObject({
      folderId: alex.homeId,
      name: "empty.txt",
      size: 0,
      partSize: MIN_PART_SIZE,
      partCount: 0,
      status: "active",
      parts: [],
    });
    expect(spy.calls).toEqual([]);
    const response = await complete(alex, session.id);
    expect(response.status).toBe(201);
    const file = FileEntry.parse(await response.json());
    expect(file).toMatchObject({
      id: session.fileId,
      name: "empty.txt",
      size: 0,
      mimeType: "application/octet-stream",
      blake3: BLAKE3,
    });
    expect(await bucketBytes(`files/${file.id}`)).toEqual(new Uint8Array(0));
  });

  it("uploads a one-part file with one put", async () => {
    const bytes = pattern(5);
    const file = await upload(alex, "a.txt", bytes, { mimeType: "text/plain" });
    expect(spy.calls).toEqual([]);
    expect(file).toMatchObject({
      name: "a.txt",
      size: 5,
      mimeType: "text/plain",
    });
    expect(await bucketBytes(`files/${file.id}`)).toEqual(bytes);

    const [session] = await rows(
      z.object({
        backend_upload_id: z.null(),
        status: z.literal("completed"),
        blake3: z.string(),
        completed_at: z.number(),
        is_new_file: z.literal(1),
        quota_user_id: z.string(),
        object_key: z.string(),
      }),
      `SELECT backend_upload_id, status, blake3, completed_at, is_new_file, quota_user_id, object_key
       FROM upload_sessions WHERE file_id = ?1`,
      file.id,
    );
    expect(session?.blake3).toBe(BLAKE3);
    expect(session?.quota_user_id).toBe(alex.id);
    expect(session?.object_key).toBe(`files/${file.id}`);
  });

  it(
    "uploads a multi-part file and the bucket holds exactly its bytes",
    SLOW,
    async () => {
      const bytes = pattern(MIN_PART_SIZE + 1, 7);
      const session = await started(alex, "big.bin", bytes.length);
      expect(session.partCount).toBe(2);
      expect(spy.calls).toEqual(["create"]);
      await sendAll(alex, session, bytes);
      const response = await complete(alex, session.id);
      expect(response.status).toBe(201);
      const stored = await bucketBytes(`files/${session.fileId}`);
      expect(stored?.length).toBe(bytes.length);
      expect(sameBytes(stored, bytes)).toBe(true);
    },
  );

  it("counts bytes_used and records a file.upload event and the version", async () => {
    const file = await upload(alex, "a.txt", pattern(5));
    expect(await bytesUsed(alex)).toBe(5);
    const events = await rows(
      z.object({ actor_user_id: z.string(), details: z.string() }),
      `SELECT actor_user_id, details FROM activity_events
       WHERE action = 'file.upload' AND target_kind = 'file' AND target_id = ?1`,
      file.id,
    );
    expect(events).toHaveLength(1);
    expect(JSON.parse(events[0]?.details ?? "{}")).toMatchObject({
      name: "a.txt",
      folderId: alex.homeId,
      size: 5,
    });
    const versions = await rows(
      z.object({ id: z.string(), object_key: z.string(), size: z.number() }),
      `SELECT v.id, v.object_key, v.size FROM versions v
       JOIN files f ON f.current_version_id = v.id WHERE f.id = ?1`,
      file.id,
    );
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({
      object_key: `files/${file.id}`,
      size: 5,
    });
  });

  it("answers 413 file_too_large above the largest file", async () => {
    await expectError(
      await start(alex, "huge.bin", MAX_FILE_SIZE + 1),
      413,
      "file_too_large",
    );
  });

  it("answers 404 for another user's folder and 400 invalid_name", async () => {
    const sam = await signIn(app, "sam@example.com");
    await expectError(
      await start(sam, "a.txt", 1, { folderId: alex.homeId }),
      404,
      "not_found",
    );
    await expectError(await start(alex, "a/b", 1), 400, "invalid_name");
  });

  it("checks the quota with the user's other active sessions", async () => {
    await setQuota(alex, 10);
    await expectError(await start(alex, "a.bin", 11), 413, "quota_exceeded");
    await started(alex, "a.bin", 6);
    await expectError(await start(alex, "b.bin", 6), 413, "quota_exceeded");
    await started(alex, "c.bin", 4);
  });

  it("lets exactly one of two concurrent starts through when both do not fit", async () => {
    await setQuota(alex, 100);
    const responses = await Promise.all([
      start(alex, "one.bin", 60),
      start(alex, "two.bin", 60),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([
      201, 413,
    ]);
  });

  it(
    "aborts the multipart upload it created when the quota says no",
    SLOW,
    async () => {
      await setQuota(alex, MIN_PART_SIZE);
      await expectError(
        await start(alex, "big.bin", MIN_PART_SIZE + 1),
        413,
        "quota_exceeded",
      );
      expect(spy.calls).toEqual(["create", "abort"]);
    },
  );

  it("answers 409 for a taken name by default, case-insensitively", async () => {
    await upload(alex, "a.txt", pattern(1));
    await expectError(await start(alex, "A.TXT", 1), 409, "name_conflict");
  });

  it("renames on start with rename", async () => {
    for (const [name, renamed] of [
      ["a.txt", "a (2).txt"],
      [".bashrc", ".bashrc (2)"],
      ["archive.tar.gz", "archive.tar (2).gz"],
    ] satisfies [string, string][]) {
      await upload(alex, name, pattern(1));
      const session = await started(alex, name, 1, { onConflict: "rename" });
      expect(session.name).toBe(renamed);
    }
    const third = await upload(alex, "a.txt", pattern(1), {
      onConflict: "rename",
    });
    expect(third.name).toBe("a (2).txt");
    const fourth = await started(alex, "a.txt", 1, { onConflict: "rename" });
    expect(fourth.name).toBe("a (3).txt");
  });

  it("keeps a renamed 255-byte name within 255 bytes", async () => {
    const long = `${"x".repeat(251)}.txt`;
    await upload(alex, long, pattern(1));
    const session = await started(alex, long, 1, { onConflict: "rename" });
    expect(session.name).toBe(`${"x".repeat(247)} (2).txt`);
    expect(utf8Length(session.name)).toBe(255);
  });

  it("renames around a folder with the same name", async () => {
    const folder = await api(app, alex, "POST", "/api/folders", {
      json: { parentId: alex.homeId, name: "Notes" },
    });
    expect(folder.status).toBe(201);
    await expectError(await start(alex, "notes", 1), 409, "name_conflict");
    const session = await started(alex, "notes", 1, { onConflict: "rename" });
    expect(session.name).toBe("notes (2)");
  });
});

describe("GET /api/uploads/{id}", () => {
  it(
    "lists the stored parts for a resume, and a re-sent part replaces the old one",
    SLOW,
    async () => {
      const bytes = pattern(MIN_PART_SIZE + 1);
      const session = await started(alex, "big.bin", bytes.length);
      expect(
        (await sendPart(alex, session.id, 2, Uint8Array.of(1))).status,
      ).toBe(200);
      const resumed = await getSession(alex, session.id);
      expect(resumed.parts).toEqual([{ partNumber: 2, size: 1 }]);
      expect(resumed.status).toBe("active");

      // The last byte is sent again with another value.
      const last = bytes.at(-1) ?? 0;
      expect(
        (await sendPart(alex, session.id, 2, Uint8Array.of(last))).status,
      ).toBe(200);
      expect(
        (await sendPart(alex, session.id, 1, bytes.subarray(0, MIN_PART_SIZE)))
          .status,
      ).toBe(200);
      expect((await getSession(alex, session.id)).parts).toEqual([
        { partNumber: 1, size: MIN_PART_SIZE },
        { partNumber: 2, size: 1 },
      ]);
      expect((await complete(alex, session.id)).status).toBe(201);
      expect(
        sameBytes(await bucketBytes(`files/${session.fileId}`), bytes),
      ).toBe(true);
    },
  );

  it("reports an active session past expires_at as expired", async () => {
    const session = await started(alex, "a.bin", 1);
    await env.DB.prepare(
      "UPDATE upload_sessions SET expires_at = 1 WHERE id = ?1",
    )
      .bind(session.id)
      .run();
    expect((await getSession(alex, session.id)).status).toBe("expired");
    await expectError(
      await sendPart(alex, session.id, 1, Uint8Array.of(1)),
      409,
      "upload_not_active",
    );
    await expectError(
      await complete(alex, session.id),
      409,
      "upload_not_active",
    );
  });

  it("answers 404 to another user and for an unknown id", async () => {
    const session = await started(alex, "a.bin", 1);
    const sam = await signIn(app, "sam@example.com");
    for (const response of [
      await api(app, sam, "GET", `/api/uploads/${session.id}`),
      await sendPart(sam, session.id, 1, Uint8Array.of(1)),
      await complete(sam, session.id),
      await api(app, sam, "DELETE", `/api/uploads/${session.id}`),
      await api(app, alex, "GET", `/api/uploads/${uuidv7()}`),
    ]) {
      await expectError(response, 404, "not_found");
    }
    expect((await getSession(alex, session.id)).status).toBe("active");
  });
});

describe("PUT /api/uploads/{id}/parts/{n}", () => {
  it("rejects a wrong Content-Length with part_size_mismatch", async () => {
    const session = await started(alex, "a.bin", 5);
    await expectError(
      await sendPart(alex, session.id, 1, pattern(4)),
      400,
      "part_size_mismatch",
    );
    const big = await started(alex, "big.bin", MIN_PART_SIZE + 1);
    // Part 1 must be a full part; part 2 holds the one remaining byte.
    await expectError(
      await sendPart(alex, big.id, 2, pattern(2)),
      400,
      "part_size_mismatch",
    );
  });

  it("answers 411 without Content-Length", async () => {
    const session = await started(alex, "a.bin", 5);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(pattern(5));
        controller.close();
      },
    });
    const response = await api(
      app,
      alex,
      "PUT",
      `/api/uploads/${session.id}/parts/1`,
      {
        body,
        headers: { "Content-Type": "application/octet-stream" },
      },
    );
    await expectError(response, 411, "length_required");
  });

  it("answers 400 for a part number outside 1 to partCount", async () => {
    const session = await started(alex, "a.bin", 5);
    for (const part of [0, 2, "abc", 100000]) {
      await expectError(
        await sendPart(alex, session.id, part, pattern(5)),
        400,
        "invalid_request",
      );
    }
    const empty = await started(alex, "empty.bin", 0);
    await expectError(
      await sendPart(alex, empty.id, 1, pattern(1)),
      400,
      "invalid_request",
    );
  });

  it("streams the body into storage without buffering it first", async () => {
    const firstChunkStored = Promise.withResolvers<undefined>();
    let received = 0;
    const streaming: StorageAdapter = {
      ...r2Storage(env.BUCKET),
      async put(key, body, length) {
        expect(body).toBeInstanceOf(ReadableStream);
        const reader = body?.getReader();
        for (;;) {
          const chunk = await reader?.read();
          if (chunk === undefined || chunk.done) {
            break;
          }
          received += z.instanceof(Uint8Array).parse(chunk.value).length;
          // Only now does the client produce the rest of the body.
          firstChunkStored.resolve(undefined);
        }
        return { key, size: length, etag: "streamed" };
      },
    };
    const streamingApp = appWith({ storage: () => streaming });
    const session = await started(alex, "stream.bin", 20);
    const body = new ReadableStream<Uint8Array>(
      {
        start(controller) {
          controller.enqueue(pattern(10));
        },
        async pull(controller) {
          await firstChunkStored.promise;
          controller.enqueue(pattern(10, 10));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    // A handler that read the whole body before calling storage would wait
    // forever for the second chunk.
    const timeout = new Promise<string>((resolve) => {
      setTimeout(() => {
        resolve("timed out: the body was buffered");
      }, 2000);
    });
    const response = await Promise.race([
      api(streamingApp, alex, "PUT", `/api/uploads/${session.id}/parts/1`, {
        body,
        headers: {
          "Content-Type": "application/octet-stream",
          "Content-Length": "20",
        },
      }),
      timeout,
    ]);
    expect(response).toBeInstanceOf(Response);
    expect(received).toBe(20);
  });
});

describe("POST /api/uploads/{id}/complete", () => {
  it(
    "answers 409 upload_incomplete before every part arrived",
    SLOW,
    async () => {
      const bytes = pattern(MIN_PART_SIZE + 1);
      const session = await started(alex, "big.bin", bytes.length);
      expect(
        (await sendPart(alex, session.id, 1, bytes.subarray(0, MIN_PART_SIZE)))
          .status,
      ).toBe(200);
      await expectError(
        await complete(alex, session.id),
        409,
        "upload_incomplete",
      );
      const single = await started(alex, "a.bin", 1);
      await expectError(
        await complete(alex, single.id),
        409,
        "upload_incomplete",
      );
    },
  );

  it("answers 409 upload_not_active the second time", async () => {
    const session = await started(alex, "a.bin", 1);
    await sendAll(alex, session, pattern(1));
    expect((await complete(alex, session.id)).status).toBe(201);
    await expectError(
      await complete(alex, session.id),
      409,
      "upload_not_active",
    );
    expect(await bytesUsed(alex)).toBe(1);
  });

  it("re-checks the quota and keeps the session active when it fails", async () => {
    const session = await started(alex, "a.bin", 5);
    await sendAll(alex, session, pattern(5));
    await setQuota(alex, 4);
    await expectError(await complete(alex, session.id), 413, "quota_exceeded");
    expect((await getSession(alex, session.id)).status).toBe("active");
    expect(await bytesUsed(alex)).toBe(0);
    await setQuota(alex, 5);
    expect((await complete(alex, session.id)).status).toBe(201);
    expect(await bytesUsed(alex)).toBe(5);
  });

  it("answers 409 when a folder took the name, then 201 with rename", async () => {
    const session = await started(alex, "x.txt", 1);
    await sendAll(alex, session, pattern(1));
    const folder = await api(app, alex, "POST", "/api/folders", {
      json: { parentId: alex.homeId, name: "X.txt" },
    });
    expect(folder.status).toBe(201);
    await expectError(await complete(alex, session.id), 409, "name_conflict");
    expect((await getSession(alex, session.id)).status).toBe("active");
    const response = await complete(alex, session.id, "rename");
    expect(response.status).toBe(201);
    expect(FileEntry.parse(await response.json()).name).toBe("x (2).txt");
  });

  it("answers 409 when a file took the name meanwhile", async () => {
    const first = await started(alex, "same.txt", 1);
    const second = await started(alex, "same.txt", 1);
    await sendAll(alex, first, pattern(1));
    await sendAll(alex, second, pattern(1));
    expect((await complete(alex, first.id)).status).toBe(201);
    await expectError(await complete(alex, second.id), 409, "name_conflict");
    const renamed = await complete(alex, second.id, "rename");
    expect(FileEntry.parse(await renamed.json()).name).toBe("same (2).txt");
  });
});

describe("DELETE /api/uploads/{id}", () => {
  it("aborts a multipart upload", SLOW, async () => {
    const bytes = pattern(MIN_PART_SIZE + 1);
    const session = await started(alex, "big.bin", bytes.length);
    await sendPart(alex, session.id, 1, bytes.subarray(0, MIN_PART_SIZE));
    const response = await api(
      app,
      alex,
      "DELETE",
      `/api/uploads/${session.id}`,
    );
    expect(response.status).toBe(204);
    expect(spy.calls).toEqual(["create", "abort"]);
    expect((await getSession(alex, session.id)).status).toBe("aborted");
    await expectError(
      await sendPart(alex, session.id, 2, Uint8Array.of(1)),
      409,
      "upload_not_active",
    );
    // A second cancel is a no-op.
    expect(
      (await api(app, alex, "DELETE", `/api/uploads/${session.id}`)).status,
    ).toBe(204);
    expect(spy.calls).toEqual(["create", "abort"]);
  });

  it("deletes the stored object of a one-part upload", async () => {
    const session = await started(alex, "a.bin", 3);
    await sendAll(alex, session, pattern(3));
    expect(await bucketBytes(`files/${session.fileId}`)).toBeDefined();
    const response = await api(
      app,
      alex,
      "DELETE",
      `/api/uploads/${session.id}`,
    );
    expect(response.status).toBe(204);
    expect(await env.BUCKET.head(`files/${session.fileId}`)).toBeNull();
    expect(
      await rows(
        z.object({ object_key: z.string() }),
        "SELECT object_key FROM object_deletions",
      ),
    ).toEqual([]);
  });

  it("answers 204 for an expired session and 409 for a completed one", async () => {
    const expired = await started(alex, "a.bin", 1);
    await env.DB.prepare(
      "UPDATE upload_sessions SET status = 'expired' WHERE id = ?1",
    )
      .bind(expired.id)
      .run();
    expect(
      (await api(app, alex, "DELETE", `/api/uploads/${expired.id}`)).status,
    ).toBe(204);
    const done = await started(alex, "b.bin", 1);
    await sendAll(alex, done, pattern(1));
    expect((await complete(alex, done.id)).status).toBe(201);
    await expectError(
      await api(app, alex, "DELETE", `/api/uploads/${done.id}`),
      409,
      "upload_not_active",
    );
  });

  it("frees the reserved quota", async () => {
    await setQuota(alex, 10);
    const session = await started(alex, "a.bin", 10);
    await expectError(await start(alex, "b.bin", 1), 413, "quota_exceeded");
    await api(app, alex, "DELETE", `/api/uploads/${session.id}`);
    await started(alex, "b.bin", 1);
  });
});

describe("CSRF on upload routes", () => {
  it("rejects parts, completion and cancel from another origin or without Origin", async () => {
    const session = await started(alex, "a.bin", 1);
    for (const origin of [{ Origin: "https://evil.example" }, {}]) {
      for (const [method, path, init] of [
        [
          "PUT",
          `/api/uploads/${session.id}/parts/1`,
          { body: pattern(1), headers: { "Content-Length": "1" } },
        ],
        [
          "POST",
          `/api/uploads/${session.id}/complete`,
          {
            body: JSON.stringify({ blake3: BLAKE3 }),
            headers: { "Content-Type": "application/json" },
          },
        ],
        ["DELETE", `/api/uploads/${session.id}`, { headers: {} }],
      ] satisfies [
        string,
        string,
        { body?: BodyInit; headers: Record<string, string> },
      ][]) {
        await expectError(
          await api(app, alex, method, path, {
            ...init,
            headers: { ...init.headers, ...origin },
            noOrigin: true,
          }),
          403,
          "csrf_rejected",
        );
      }
    }
    const untouched = await getSession(alex, session.id);
    expect(untouched.status).toBe("active");
    expect(untouched.parts).toEqual([]);
    expect(await bucketBytes(`files/${session.fileId}`)).toBeUndefined();
  });
});

describe("rename exhaustion", () => {
  /** Live folders named `a (2).txt` to `a (last).txt` in the home folder. */
  async function takeNumbered(last: number): Promise<void> {
    await env.DB.prepare(
      `WITH RECURSIVE n (i) AS (SELECT 2 UNION ALL SELECT i + 1 FROM n WHERE i < ?4)
       INSERT INTO folders (id, parent_id, owner_id, name, name_key, created_at, created_by, updated_at)
       SELECT lower(hex(randomblob(16))), ?1, ?2, 'a (' || i || ').txt', 'a (' || i || ').txt', ?3, ?2, ?3
       FROM n WHERE NOT EXISTS (
         SELECT 1 FROM folders WHERE parent_id = ?1 AND name = 'a (' || i || ').txt')`,
    )
      .bind(alex.homeId, alex.id, Date.now(), last)
      .run();
  }

  it("answers 409 once a (2) to a (501) are taken", async () => {
    await upload(alex, "a.txt", pattern(1));
    await takeNumbered(MAX_RENAME_CANDIDATES);
    const session = await started(alex, "a.txt", 1, { onConflict: "rename" });
    expect(session.name).toBe(`a (${String(MAX_RENAME_CANDIDATES + 1)}).txt`);
    await takeNumbered(MAX_RENAME_CANDIDATES + 1);
    await expectError(
      await start(alex, "a.txt", 1, { onConflict: "rename" }),
      409,
      "name_conflict",
    );
  });
});

/** A promise to pause a storage call at, and one to let it go on. */
function gate(): {
  reached: PromiseWithResolvers<undefined>;
  release: PromiseWithResolvers<undefined>;
  pass: () => Promise<void>;
} {
  const reached = Promise.withResolvers<undefined>();
  const release = Promise.withResolvers<undefined>();
  return {
    reached,
    release,
    pass: async () => {
      reached.resolve(undefined);
      await release.promise;
    },
  };
}

/** Real R2 storage, with some methods replaced, that records every call by name. */
function countingStorage(overrides: Partial<StorageAdapter> = {}): {
  storage: StorageAdapter;
  calls: string[];
} {
  const inner: StorageAdapter = { ...r2Storage(env.BUCKET), ...overrides };
  const calls: string[] = [];
  return {
    calls,
    storage: {
      get: (key, range) => {
        calls.push("get");
        return inner.get(key, range);
      },
      head: (key) => {
        calls.push("head");
        return inner.head(key);
      },
      put: (key, body, length) => {
        calls.push("put");
        return inner.put(key, body, length);
      },
      delete: (keys) => {
        calls.push("delete");
        return inner.delete(keys);
      },
      list: (prefix, cursor) => {
        calls.push("list");
        return inner.list(prefix, cursor);
      },
      createMultipart: (key) => {
        calls.push("createMultipart");
        return inner.createMultipart(key);
      },
      uploadPart: (key, uploadId, partNumber, body, length) => {
        calls.push("uploadPart");
        return inner.uploadPart(key, uploadId, partNumber, body, length);
      },
      completeMultipart: (key, uploadId, parts) => {
        calls.push("completeMultipart");
        return inner.completeMultipart(key, uploadId, parts);
      },
      abortMultipart: (key, uploadId) => {
        calls.push("abortMultipart");
        return inner.abortMultipart(key, uploadId);
      },
    },
  };
}

/** Real R2 storage that runs `after` once an object has been assembled. */
function afterAssembly(after: () => Promise<void>): StorageAdapter {
  const r2 = r2Storage(env.BUCKET);
  return countingStorage({
    async completeMultipart(key, uploadId, parts) {
      const info = await r2.completeMultipart(key, uploadId, parts);
      await after();
      return info;
    },
    async put(key, body, length) {
      const info = await r2.put(key, body, length);
      if (length === 0) {
        await after();
      }
      return info;
    },
  }).storage;
}

function cancel(user: TestUser, sessionId: string): Promise<Response> {
  return api(app, user, "DELETE", `/api/uploads/${sessionId}`);
}

async function takeName(user: TestUser, name: string): Promise<void> {
  const response = await api(app, user, "POST", "/api/folders", {
    json: { parentId: user.homeId, name },
  });
  expect(response.status).toBe(201);
}

/** Whether the session's file row and its object exist. */
async function fileAndObject(
  session: UploadSession,
): Promise<{ row: boolean; object: boolean }> {
  const files = await rows(
    z.object({ id: z.string() }),
    "SELECT id FROM files WHERE id = ?1",
    session.fileId,
  );
  const object = await env.BUCKET.head(`files/${session.fileId}`);
  return { row: files.length === 1, object: object !== null };
}

async function outbox(): Promise<string[]> {
  const queued = await rows(
    z.object({ object_key: z.string() }),
    "SELECT object_key FROM object_deletions ORDER BY object_key",
  );
  return queued.map((row) => row.object_key);
}

const DAY_MS = 24 * 60 * 60 * 1000;

describe("objects of sessions that never commit", () => {
  it(
    "deletes a multipart object assembled before a name_conflict, once cancelled",
    SLOW,
    async () => {
      app = appWith({
        storage: () => afterAssembly(() => takeName(alex, "big.bin")),
      });
      const bytes = pattern(MIN_PART_SIZE + 1);
      const session = await started(alex, "big.bin", bytes.length);
      await sendAll(alex, session, bytes);
      await expectError(await complete(alex, session.id), 409, "name_conflict");
      expect(await fileAndObject(session)).toEqual({
        row: false,
        object: true,
      });

      expect((await cancel(alex, session.id)).status).toBe(204);
      await runHourlyJobs(env.DB, only(r2Storage(env.BUCKET)), Date.now());
      expect(await fileAndObject(session)).toEqual({
        row: false,
        object: false,
      });
      expect(await outbox()).toEqual([]);
      expect(await bytesUsed(alex)).toBe(0);
    },
  );

  it(
    "deletes a multipart object assembled before a quota_exceeded, once expired",
    SLOW,
    async () => {
      app = appWith({
        storage: () => afterAssembly(() => setQuota(alex, 1)),
      });
      const bytes = pattern(MIN_PART_SIZE + 1);
      const session = await started(alex, "big.bin", bytes.length);
      await sendAll(alex, session, bytes);
      await expectError(
        await complete(alex, session.id),
        413,
        "quota_exceeded",
      );
      expect(await fileAndObject(session)).toEqual({
        row: false,
        object: true,
      });

      await runHourlyJobs(
        env.DB,
        only(r2Storage(env.BUCKET)),
        Date.now() + 10 * DAY_MS,
      );
      expect((await getSession(alex, session.id)).status).toBe("expired");
      expect(await fileAndObject(session)).toEqual({
        row: false,
        object: false,
      });
      expect(await outbox()).toEqual([]);
      expect(await bytesUsed(alex)).toBe(0);
    },
  );

  it("deletes the empty object of a partCount 0 session after a conflict and a cancel", async () => {
    app = appWith({
      storage: () => afterAssembly(() => takeName(alex, "empty.txt")),
    });
    const session = await started(alex, "empty.txt", 0);
    await expectError(await complete(alex, session.id), 409, "name_conflict");
    expect(await fileAndObject(session)).toEqual({ row: false, object: true });

    expect((await cancel(alex, session.id)).status).toBe(204);
    await runHourlyJobs(env.DB, only(r2Storage(env.BUCKET)), Date.now());
    expect(await fileAndObject(session)).toEqual({
      row: false,
      object: false,
    });
  });

  it("handles a file, not only a folder, that takes the name during assembly", async () => {
    await upload(alex, "other.txt", pattern(1));
    app = appWith({
      storage: () =>
        afterAssembly(async () => {
          await env.DB.prepare(
            "UPDATE files SET name = 'empty.txt', name_key = 'empty.txt' WHERE name = 'other.txt'",
          ).run();
        }),
    });
    const session = await started(alex, "empty.txt", 0);
    const done = await complete(alex, session.id, "rename");
    expect(done.status).toBe(201);
    expect(FileEntry.parse(await done.json()).name).toBe("empty (2).txt");
  });

  it(
    "answers the name and quota pre-checks before any storage call",
    SLOW,
    async () => {
      const counted = countingStorage();
      app = appWith({ storage: () => counted.storage });
      const bytes = pattern(MIN_PART_SIZE + 1);
      const session = await started(alex, "big.bin", bytes.length);
      const empty = await started(alex, "empty.txt", 0);
      await sendAll(alex, session, bytes);
      counted.calls.length = 0;

      await takeName(alex, "BIG.bin");
      await takeName(alex, "Empty.txt");
      await expectError(await complete(alex, session.id), 409, "name_conflict");
      await expectError(await complete(alex, empty.id), 409, "name_conflict");
      await setQuota(alex, bytes.length - 1);
      await expectError(
        await complete(alex, session.id, "rename"),
        413,
        "quota_exceeded",
      );
      expect(counted.calls).toEqual([]);

      await setQuota(alex, null);
      expect((await complete(alex, session.id, "rename")).status).toBe(201);
      expect(counted.calls).toEqual(["completeMultipart"]);
    },
  );
});

it("does not finish into a folder that is trashed meanwhile", async () => {
  const made = await api(app, alex, "POST", "/api/folders", {
    json: { name: "Photos", parentId: alex.homeId },
  });
  const { id } = CreatedFolder.parse(await made.json());
  const session = await started(alex, "a.bin", 3, { folderId: id });
  await sendAll(alex, session, pattern(3));
  const trashed = (action: "trash" | "restore") =>
    api(app, alex, "POST", `/api/items/${action}`, {
      json: { items: [{ kind: "folder", id }] },
    });
  const r2 = only(r2Storage(env.BUCKET));
  const finish = (db: Db) =>
    completeUpload(db, r2, alex.id, session.id, {
      blake3: BLAKE3,
      onConflict: "fail",
    });
  await expect(finish(racing(() => trashed("trash")))).rejects.toMatchObject({
    code: "not_found",
  });
  expect((await fileAndObject(session)).row).toBe(false);
  // The session is still active: it can finish once the folder is back.
  await trashed("restore");
  await finish(env.DB);
  expect(await fileAndObject(session)).toEqual({ row: true, object: true });
});

describe("complete against cancel", () => {
  it(
    "leaves no object when a multipart upload is cancelled after assembly",
    SLOW,
    async () => {
      const paused = gate();
      app = appWith({ storage: () => afterAssembly(paused.pass) });
      const bytes = pattern(MIN_PART_SIZE + 1);
      const session = await started(alex, "big.bin", bytes.length);
      await sendAll(alex, session, bytes);

      const completing = complete(alex, session.id);
      await paused.reached.promise;
      // The object is assembled; the cancel wins the race to D1.
      expect((await cancel(alex, session.id)).status).toBe(204);
      paused.release.resolve(undefined);
      await expectError(await completing, 409, "upload_not_active");
      // The completion queued the object it had assembled.
      await runHourlyJobs(env.DB, only(r2Storage(env.BUCKET)), Date.now());
      expect(await fileAndObject(session)).toEqual({
        row: false,
        object: false,
      });
      expect(await outbox()).toEqual([]);
    },
  );

  it("leaves no object when a one-part upload is cancelled during completion", async () => {
    const paused = gate();
    const r2 = r2Storage(env.BUCKET);
    const session = await started(alex, "a.bin", 3);
    await sendAll(alex, session, pattern(3));
    // The cancel stops in its immediate delete, after its batch.
    const cancelApp = appWith({
      storage: () =>
        countingStorage({
          async delete(keys) {
            await paused.pass();
            await r2.delete(keys);
          },
        }).storage,
    });
    const cancelling = api(
      cancelApp,
      alex,
      "DELETE",
      `/api/uploads/${session.id}`,
    );
    await paused.reached.promise;
    await expectError(
      await complete(alex, session.id),
      409,
      "upload_not_active",
    );
    paused.release.resolve(undefined);
    expect((await cancelling).status).toBe(204);
    await runHourlyJobs(env.DB, only(r2), Date.now());
    expect(await fileAndObject(session)).toEqual({
      row: false,
      object: false,
    });
  });

  it("keeps a late write queued when an immediate delete is in flight", async () => {
    const r2 = r2Storage(env.BUCKET);
    const session = await started(alex, "a.bin", 3);
    await sendAll(alex, session, pattern(3));
    const key = `files/${session.fileId}`;
    // Between the cancel's storage delete and its queue cleanup, a late
    // one-part write lands and re-queues the key.
    const cancelApp = appWith({
      storage: () =>
        countingStorage({
          async delete(keys) {
            await r2.delete(keys);
            await env.BUCKET.put(key, "late");
            await queueLateObjectStatement(
              env.DB,
              { object_key: key, storage_id: "r2" },
              Date.now(),
            ).run();
          },
        }).storage,
    });
    expect(
      (await api(cancelApp, alex, "DELETE", `/api/uploads/${session.id}`))
        .status,
    ).toBe(204);
    expect(await outbox()).toEqual([key]);
    await runHourlyJobs(env.DB, only(r2), Date.now() + 1000);
    expect(await env.BUCKET.head(key)).toBeNull();
    expect(await outbox()).toEqual([]);
  });

  it.each([
    ["one-part", 3],
    ["multipart", MIN_PART_SIZE + 1],
  ])(
    "keeps the file row and the object together when a %s complete and a cancel race",
    SLOW,
    async (_kind, size) => {
      const bytes = pattern(size);
      const session = await started(alex, "race.bin", size);
      await sendAll(alex, session, bytes);
      const [completed, cancelled] = await Promise.all([
        complete(alex, session.id),
        cancel(alex, session.id),
      ]);
      expect([201, 409]).toContain(completed.status);
      expect([204, 409]).toContain(cancelled.status);
      // Exactly one of them won.
      expect(completed.status === 201).toBe(cancelled.status === 409);
      await runHourlyJobs(env.DB, only(r2Storage(env.BUCKET)), Date.now());
      const state = await fileAndObject(session);
      expect(state.row).toBe(state.object);
      expect(state.row).toBe(completed.status === 201);
    },
  );
});

describe("re-sent part of a one-part upload", () => {
  it("answers 200 from the stored part without writing again, so the committed bytes stay", async () => {
    const paused = gate();
    const r2 = r2Storage(env.BUCKET);
    let target = "";
    let puts = 0;
    app = appWith({
      storage: () =>
        countingStorage({
          async put(key, body, length) {
            if (key === target) {
              puts += 1;
              if (puts > 1) {
                // A slow re-send: without the fix it would wait here and
                // write after the completion.
                await paused.pass();
              }
            }
            return r2.put(key, body, length);
          },
        }).storage,
    });
    const first = pattern(5);
    const session = await started(alex, "a.bin", 5);
    target = `files/${session.fileId}`;
    expect((await sendPart(alex, session.id, 1, first)).status).toBe(200);

    const resent = await Promise.race([
      sendPart(alex, session.id, 1, pattern(5, 100)),
      paused.reached.promise.then(() => "the re-send wrote to storage"),
    ]);
    expect(resent).toBeInstanceOf(Response);
    if (!(resent instanceof Response)) {
      return;
    }
    expect(resent.status).toBe(200);
    expect(UploadedPart.parse(await resent.json())).toEqual({
      partNumber: 1,
      size: 5,
    });
    expect(puts).toBe(1);

    const completed = await complete(alex, session.id);
    expect(completed.status).toBe(201);
    paused.release.resolve(undefined);
    expect(await bucketBytes(target)).toEqual(first);
    const download = await api(
      app,
      alex,
      "GET",
      `/api/files/${session.fileId}/raw`,
    );
    expect(download.status).toBe(200);
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(first);
  });
});
