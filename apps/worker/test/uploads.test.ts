/**
 * Upload sessions end to end: start, parts, resume, completion, quotas,
 * names, cancellation and streaming, with real local D1 and R2.
 */
import {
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
import { utf8Length } from "../src/names";
import { r2Storage, type StorageAdapter } from "../src/storage";
import { expectedPartSize, planParts } from "../src/uploads";
import { uuidv7 } from "../src/uuid";
import {
  api,
  clearBucket,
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

let spy = spyStorage();
let app = createApp({ storage: () => spy.storage });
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
  app = createApp({ storage: () => spy.storage });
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
          received += chunk.value.length;
          // Only now does the client produce the rest of the body.
          firstChunkStored.resolve(undefined);
        }
        return { key, size: length, etag: "streamed" };
      },
    };
    const streamingApp = createApp({ storage: () => streaming });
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
