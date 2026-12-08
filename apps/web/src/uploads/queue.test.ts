import type {
  CompleteUploadRequest,
  CreateUploadRequest,
  ErrorCode,
  FileEntry,
  UploadedPart,
  UploadSession,
} from "@cheaperdrive/api";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { GENERIC_UPLOAD_MESSAGE, QUOTA_EXCEEDED_MESSAGE } from "./messages";
import {
  declaredMimeType,
  PART_CONCURRENCY,
  UploadQueue,
  type UploadQueueDeps,
} from "./queue";
import type { SendPartOptions } from "./xhr";

const FOLDER = "01938a6e-7a00-7000-8000-000000000001";
const HEX = "af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262";

/** A promise with its resolve and reject exposed. */
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** An API error with a code, as the Worker sends it. */
function apiError(status: number, code: ErrorCode): ApiError {
  return new ApiError(status, { code, serverMessage: "From the server." });
}

/** A file of `size` bytes. Sessions in these tests use 2-byte parts. */
function file(name: string, size: number, type = "text/plain"): File {
  return new File([new Uint8Array(size)], name, { type });
}

let nextSession = 1;

/** A session for `request`, with 2-byte parts. */
function sessionFor(
  request: CreateUploadRequest,
  overrides: Partial<UploadSession> = {},
): UploadSession {
  const n = nextSession++;
  return {
    id: `session-${String(n)}`,
    fileId: `file-${String(n)}`,
    folderId: request.folderId,
    name: request.name,
    size: request.size,
    partSize: 2,
    partCount: Math.ceil(request.size / 2),
    status: "active",
    expiresAt: 0,
    parts: [],
    ...overrides,
  };
}

/** The file entry a completion returns. */
function entryFor(session: UploadSession, name = session.name): FileEntry {
  return {
    id: session.fileId,
    folderId: session.folderId,
    name,
    size: session.size,
    mimeType: "text/plain",
    blake3: HEX,
    createdAt: 1,
    updatedAt: 1,
  };
}

/** One recorded part upload, which the test settles. */
interface PartCall {
  uploadId: string;
  partNumber: number;
  size: number;
  options: SendPartOptions;
  resolve: () => void;
  reject: (error: unknown) => void;
}

/** Fakes for every dependency, with call logs. */
function setup(overrides: Partial<UploadQueueDeps> = {}) {
  const sessions = new Map<string, UploadSession>();
  const parts: PartCall[] = [];
  const hashes: { signal: AbortSignal; resolve: (hex: string) => void }[] = [];
  const log: string[] = [];
  const uploaded: FileEntry[] = [];
  /** The folder of every `onFileUploaded` call, in order. */
  const refreshed: string[] = [];

  const api = {
    createUpload: vi.fn((request: CreateUploadRequest) => {
      log.push(`create ${request.name} ${request.onConflict ?? ""}`);
      const session = sessionFor(request);
      sessions.set(session.id, session);
      return Promise.resolve(session);
    }),
    getUpload: vi.fn((id: string) => {
      log.push(`get ${id}`);
      const session = sessions.get(id);
      return session === undefined
        ? Promise.reject(apiError(404, "not_found"))
        : Promise.resolve(session);
    }),
    completeUpload: vi.fn((id: string, request: CompleteUploadRequest) => {
      log.push(`complete ${id} ${request.onConflict ?? ""}`);
      const session = sessions.get(id);
      if (session === undefined)
        return Promise.reject(apiError(404, "not_found"));
      return Promise.resolve(entryFor(session));
    }),
    cancelUpload: vi.fn((id: string) => {
      log.push(`delete ${id}`);
      return Promise.resolve();
    }),
  };

  const sendPart = vi.fn(
    (
      uploadId: string,
      partNumber: number,
      body: Blob,
      options: SendPartOptions,
    ): Promise<UploadedPart> => {
      const d = deferred<UploadedPart>();
      parts.push({
        uploadId,
        partNumber,
        size: body.size,
        options,
        resolve: () => {
          const session = sessions.get(uploadId);
          session?.parts.push({ partNumber, size: body.size });
          d.resolve({ partNumber, size: body.size });
        },
        reject: d.reject,
      });
      options.signal.addEventListener("abort", () => {
        d.reject(new DOMException("Aborted", "AbortError"));
      });
      return d.promise;
    },
  );

  const hash = vi.fn((_blob: Blob, { signal }: { signal: AbortSignal }) => {
    const d = deferred<string>();
    hashes.push({ signal, resolve: d.resolve });
    signal.addEventListener("abort", () => {
      d.reject(new DOMException("Aborted", "AbortError"));
    });
    return d.promise;
  });

  const queue = new UploadQueue({
    api,
    sendPart,
    hash,
    onFileUploaded: (folderId, entry) => {
      refreshed.push(folderId);
      if (entry !== null) uploaded.push(entry);
    },
    wait: () => Promise.resolve(),
    random: () => 0,
    ...overrides,
  });

  /** Resolves every open part and hash, until the queue is idle. */
  async function finishAll(): Promise<void> {
    for (let i = 0; i < 50; i++) {
      await flush();
      const open = parts.filter((p) => !p.options.signal.aborted);
      for (const p of open.splice(0)) p.resolve();
      parts.length = 0;
      for (const h of hashes.splice(0)) h.resolve(HEX);
      await flush();
      if (!queue.getSnapshot().busy || queue.getSnapshot().conflict !== null) {
        return;
      }
    }
  }

  return {
    api,
    sendPart,
    hash,
    queue,
    parts,
    hashes,
    log,
    uploaded,
    refreshed,
    sessions,
    finishAll,
  };
}

/** Lets pending promise callbacks run. */
async function flush(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

/** The status of every item, in order. */
function statuses(queue: UploadQueue): string[] {
  return queue.getSnapshot().items.map((i) => i.status);
}

describe("declaredMimeType", () => {
  it("lower-cases a valid type", () => {
    expect(declaredMimeType(new Blob([], { type: "Image/JPEG" }))).toBe(
      "image/jpeg",
    );
  });

  it.each(["", "text/plain; charset=utf-8", "nonsense"])("omits %j", (type) => {
    expect(declaredMimeType(new Blob([], { type }))).toBeUndefined();
  });
});

describe("UploadQueue", () => {
  it("uploads one file: session, parts and hash in parallel, then complete", async () => {
    const t = setup();
    t.queue.add([file("a.txt", 5, "TEXT/Plain")], FOLDER);
    await flush();

    // No abort signal: Cancel must not lose the id of a session the server
    // is already creating.
    expect(t.api.createUpload).toHaveBeenCalledWith({
      folderId: FOLDER,
      name: "a.txt",
      size: 5,
      mimeType: "text/plain",
      onConflict: "fail",
    });
    // Hashing starts as soon as the session exists, alongside the parts.
    expect(t.hash).toHaveBeenCalledTimes(1);
    expect(t.parts.map((p) => [p.partNumber, p.size])).toEqual([
      [1, 2],
      [2, 2],
      [3, 1],
    ]);
    expect(statuses(t.queue)).toEqual(["uploading"]);

    for (const p of t.parts) p.resolve();
    await flush();
    // Parts done, hash not yet: still finishing, no completion.
    expect(statuses(t.queue)).toEqual(["finishing"]);
    expect(t.api.completeUpload).not.toHaveBeenCalled();

    t.hashes[0]?.resolve(HEX);
    await flush();
    // No abort signal: once sent, the completion may store the file at any
    // moment, so it is never aborted.
    expect(t.api.completeUpload).toHaveBeenCalledWith(
      "session-" + String(nextSession - 1),
      { blake3: HEX, onConflict: "fail" },
    );
    expect(t.api.completeUpload.mock.calls[0]).toHaveLength(2);
    expect(statuses(t.queue)).toEqual(["done"]);
    expect(t.uploaded.map((f) => f.name)).toEqual(["a.txt"]);
    expect(t.refreshed).toEqual([FOLDER]);
    expect(t.queue.getSnapshot().announcements.map((a) => a.text)).toEqual([
      "a.txt uploaded.",
    ]);
    expect(t.queue.getSnapshot().busy).toBe(false);
  });

  it("completes an empty file without parts", async () => {
    const t = setup();
    t.queue.add([file("empty.txt", 0)], FOLDER);
    await flush();
    expect(t.sendPart).not.toHaveBeenCalled();
    t.hashes[0]?.resolve(HEX);
    await flush();
    expect(statuses(t.queue)).toEqual(["done"]);
  });

  it("omits an invalid declared type", async () => {
    const t = setup();
    t.queue.add([file("a.bin", 1, "")], FOLDER);
    await flush();
    expect(t.api.createUpload.mock.calls[0]?.[0]).not.toHaveProperty(
      "mimeType",
    );
  });

  it("sends at most 3 parts of a file at a time", async () => {
    const t = setup();
    t.queue.add([file("big.bin", 12)], FOLDER); // 6 parts
    await flush();
    expect(PART_CONCURRENCY).toBe(3);
    expect(t.parts.map((p) => p.partNumber)).toEqual([1, 2, 3]);

    t.parts[1]?.resolve();
    await flush();
    expect(t.parts.map((p) => p.partNumber)).toEqual([1, 2, 3, 4]);
    expect(t.sendPart).toHaveBeenCalledTimes(4);

    for (const p of t.parts) p.resolve();
    await flush();
    expect(t.parts.map((p) => p.partNumber)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("uploads files one after another, in order", async () => {
    const t = setup();
    t.queue.add([file("1.txt", 1), file("2.txt", 1)], FOLDER);
    await flush();
    expect(statuses(t.queue)).toEqual(["uploading", "waiting"]);
    expect(t.api.createUpload).toHaveBeenCalledTimes(1);

    await t.finishAll();
    expect(statuses(t.queue)).toEqual(["done", "done"]);
    expect(t.log.filter((l) => l.startsWith("create"))).toEqual([
      "create 1.txt fail",
      "create 2.txt fail",
    ]);
    // The second file starts only after the first completed.
    expect(t.log.indexOf("create 2.txt fail")).toBeGreaterThan(
      t.log.findIndex((l) => l.startsWith("complete")),
    );
  });

  it("reports progress as stored plus in-flight bytes", async () => {
    const t = setup();
    t.queue.add([file("a.bin", 6)], FOLDER);
    await flush();
    t.parts[0]?.options.onProgress?.(1);
    expect(t.queue.getSnapshot().items[0]?.bytesSent).toBe(1);
    t.parts[1]?.resolve();
    await flush();
    expect(t.queue.getSnapshot().items[0]?.bytesSent).toBe(3);
  });

  it("retries a part after network errors and 5xx, then succeeds", async () => {
    const waits: number[] = [];
    const t = setup({
      wait: (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
    });
    t.queue.add([file("a.bin", 1)], FOLDER);
    await flush();
    t.parts[0]?.reject(new ApiError(0, { failure: "network" }));
    await flush();
    t.parts[1]?.reject(new ApiError(503, { failure: "invalid-response" }));
    await flush();
    expect(t.parts).toHaveLength(3);
    t.parts[2]?.resolve();
    t.hashes[0]?.resolve(HEX);
    await flush();
    expect(waits).toEqual([1000, 2000]);
    expect(statuses(t.queue)).toEqual(["done"]);
  });

  it("fails a part at once on 409 upload_not_active, and stops hashing", async () => {
    const t = setup();
    t.queue.add([file("a.bin", 1)], FOLDER);
    await flush();
    t.parts[0]?.reject(apiError(409, "upload_not_active"));
    await flush();
    expect(t.sendPart).toHaveBeenCalledTimes(1);
    expect(t.queue.getSnapshot().items[0]).toMatchObject({
      status: "failed",
      error: "This upload is no longer active.",
    });
    expect(t.hashes[0]?.signal.aborted).toBe(true);
  });

  it("shows the quota message and announces the failure once", async () => {
    const t = setup();
    t.api.createUpload.mockRejectedValueOnce(apiError(413, "quota_exceeded"));
    t.queue.add([file("a.bin", 1), file("b.bin", 1)], FOLDER);
    await flush();
    expect(t.queue.getSnapshot().items[0]).toMatchObject({
      status: "failed",
      error: QUOTA_EXCEEDED_MESSAGE,
    });
    await t.finishAll();
    expect(t.queue.getSnapshot().announcements.map((a) => a.text)).toEqual([
      `a.bin failed: ${QUOTA_EXCEEDED_MESSAGE}`,
      "b.bin uploaded.",
    ]);
  });

  it("never shows server text for a 5xx", async () => {
    const t = setup();
    t.api.completeUpload.mockRejectedValueOnce(
      new ApiError(500, { code: "internal", serverMessage: "stack trace" }),
    );
    t.queue.add([file("a.bin", 1)], FOLDER);
    await t.finishAll();
    expect(t.queue.getSnapshot().items[0]?.error).toBe(GENERIC_UPLOAD_MESSAGE);
  });

  it("rejects a file whose name breaks the name rules without a request", async () => {
    const t = setup();
    t.queue.add([file("a\u0001b", 1)], FOLDER);
    await flush();
    expect(t.api.createUpload).not.toHaveBeenCalled();
    expect(t.queue.getSnapshot().items[0]?.status).toBe("failed");
  });

  describe("same name", () => {
    it("Keep both retries with rename and records the new name", async () => {
      const t = setup();
      t.api.createUpload.mockImplementationOnce(() => {
        t.log.push("create a.txt fail");
        return Promise.reject(apiError(409, "name_conflict"));
      });
      t.queue.add([file("a.txt", 1)], FOLDER);
      await flush();
      expect(t.queue.getSnapshot().conflict).toEqual({
        itemId: t.queue.getSnapshot().items[0]?.id,
        name: "a.txt",
        stage: "start",
        othersInBatch: 0,
      });
      // The queue waits for the answer.
      expect(t.api.createUpload).toHaveBeenCalledTimes(1);

      t.api.createUpload.mockImplementationOnce((request) => {
        const session = sessionFor(request, { name: "a (2).txt" });
        t.sessions.set(session.id, session);
        return Promise.resolve(session);
      });
      t.queue.resolveConflict("rename", false);
      expect(t.queue.getSnapshot().conflict).toBeNull();
      await t.finishAll();
      expect(t.api.createUpload.mock.calls[1]?.[0].onConflict).toBe("rename");
      expect(t.queue.getSnapshot().items[0]).toMatchObject({
        status: "done",
        savedAs: "a (2).txt",
      });
    });

    it("Skip skips the file and the queue goes on", async () => {
      const t = setup();
      t.api.createUpload.mockRejectedValueOnce(apiError(409, "name_conflict"));
      t.queue.add([file("a.txt", 1), file("b.txt", 1)], FOLDER);
      await flush();
      expect(t.queue.getSnapshot().conflict?.othersInBatch).toBe(1);
      t.queue.resolveConflict("skip", false);
      await t.finishAll();
      expect(statuses(t.queue)).toEqual(["skipped", "done"]);
      expect(t.api.cancelUpload).not.toHaveBeenCalled();
    });

    it("applies the answer to the rest of the batch", async () => {
      const t = setup();
      t.api.createUpload.mockRejectedValue(apiError(409, "name_conflict"));
      t.queue.add(
        [file("a.txt", 1), file("b.txt", 1), file("c.txt", 1)],
        FOLDER,
      );
      await flush();
      t.queue.resolveConflict("skip", true);
      await flush();
      expect(t.queue.getSnapshot().conflict).toBeNull();
      expect(statuses(t.queue)).toEqual(["skipped", "skipped", "skipped"]);

      // A new batch asks again.
      t.queue.add([file("d.txt", 1)], FOLDER);
      await flush();
      expect(t.queue.getSnapshot().conflict?.name).toBe("d.txt");
    });

    it("asks again at completion; Keep both completes with rename", async () => {
      const t = setup();
      t.api.completeUpload.mockRejectedValueOnce(
        apiError(409, "name_conflict"),
      );
      t.queue.add([file("a.txt", 1)], FOLDER);
      await t.finishAll();
      expect(t.queue.getSnapshot().conflict).toMatchObject({
        name: "a.txt",
        stage: "complete",
      });
      t.queue.resolveConflict("rename", false);
      await flush();
      expect(
        t.api.completeUpload.mock.calls.map((c) => c[1].onConflict),
      ).toEqual(["fail", "rename"]);
      expect(statuses(t.queue)).toEqual(["done"]);
    });

    it("Skip at completion cancels the session with DELETE", async () => {
      const t = setup();
      t.api.completeUpload.mockRejectedValueOnce(
        apiError(409, "name_conflict"),
      );
      t.queue.add([file("a.txt", 1)], FOLDER);
      await t.finishAll();
      const sessionId = [...t.sessions.keys()][0];
      t.queue.resolveConflict("skip", false);
      await flush();
      expect(t.api.cancelUpload).toHaveBeenCalledWith(sessionId);
      expect(statuses(t.queue)).toEqual(["skipped"]);
    });
  });

  it("Cancel aborts the parts and hashing, then sends DELETE", async () => {
    const t = setup();
    t.queue.add([file("a.bin", 6), file("b.bin", 1)], FOLDER);
    await flush();
    const sessionId = t.parts[0]?.uploadId;
    const id = t.queue.getSnapshot().items[0]?.id ?? "";

    await t.queue.cancel(id);
    expect(t.parts.every((p) => p.options.signal.aborted)).toBe(true);
    expect(t.hashes[0]?.signal.aborted).toBe(true);
    expect(t.api.cancelUpload).toHaveBeenCalledWith(sessionId);
    await t.finishAll();
    expect(statuses(t.queue)).toEqual(["cancelled", "done"]);
    // Cancelling is not announced as a failure.
    expect(t.queue.getSnapshot().announcements.map((a) => a.text)).toEqual([
      "b.bin uploaded.",
    ]);
  });

  it("Cancel during POST /api/uploads deletes the session that arrives after", async () => {
    const t = setup();
    // A gated create: the server has the request, its answer comes later.
    const gate = deferred<UploadSession>();
    let request: CreateUploadRequest | undefined;
    t.api.createUpload.mockImplementationOnce((r) => {
      request = r;
      return gate.promise;
    });
    t.queue.add([file("a.bin", 4), file("b.bin", 1)], FOLDER);
    await flush();
    expect(t.api.createUpload).toHaveBeenCalledTimes(1);

    await t.queue.cancel(t.queue.getSnapshot().items[0]?.id ?? "");
    expect(statuses(t.queue)[0]).toBe("cancelled");
    expect(t.api.cancelUpload).not.toHaveBeenCalled();
    // The queue does not wait for the answer: the next file starts.
    await flush();
    expect(t.api.createUpload).toHaveBeenCalledTimes(2);

    if (request === undefined) throw new Error("no create request");
    const late = sessionFor(request);
    gate.resolve(late);
    await flush();
    expect(t.api.cancelUpload).toHaveBeenCalledWith(late.id);
    expect(t.parts.some((p) => p.uploadId === late.id)).toBe(false);
    await t.finishAll();
    expect(statuses(t.queue)).toEqual(["cancelled", "done"]);
    expect(t.queue.getSnapshot().announcements.map((a) => a.text)).toEqual([
      "b.bin uploaded.",
    ]);
  });

  it("Cancel during POST /api/uploads sends no DELETE when the POST fails", async () => {
    const t = setup();
    const gate = deferred<UploadSession>();
    t.api.createUpload.mockImplementationOnce(() => gate.promise);
    t.queue.add([file("a.bin", 4)], FOLDER);
    await flush();
    await t.queue.cancel(t.queue.getSnapshot().items[0]?.id ?? "");
    gate.reject(apiError(413, "quota_exceeded"));
    await flush();
    expect(t.api.cancelUpload).not.toHaveBeenCalled();
    expect(statuses(t.queue)).toEqual(["cancelled"]);
    expect(t.queue.getSnapshot().announcements).toEqual([]);
  });

  it("Cancel on a waiting file sends nothing", async () => {
    const t = setup();
    t.queue.add([file("a.bin", 1), file("b.bin", 1)], FOLDER);
    await flush();
    await t.queue.cancel(t.queue.getSnapshot().items[1]?.id ?? "");
    await t.finishAll();
    expect(statuses(t.queue)).toEqual(["done", "cancelled"]);
    expect(t.api.createUpload).toHaveBeenCalledTimes(1);
    expect(t.api.cancelUpload).not.toHaveBeenCalled();
  });

  it("Retry resumes the session and sends only the missing parts", async () => {
    const t = setup();
    t.queue.add([file("a.bin", 6)], FOLDER);
    await flush();
    t.parts[0]?.resolve();
    t.parts[2]?.resolve();
    await flush();
    t.parts[1]?.reject(new ApiError(400, { failure: "invalid-response" }));
    await flush();
    expect(statuses(t.queue)).toEqual(["failed"]);
    const sessionId = t.parts[0]?.uploadId ?? "";

    t.parts.length = 0;
    t.queue.retry(t.queue.getSnapshot().items[0]?.id ?? "");
    await flush();
    expect(t.api.getUpload).toHaveBeenCalledWith(
      sessionId,
      expect.any(AbortSignal),
    );
    expect(t.api.createUpload).toHaveBeenCalledTimes(1);
    expect(t.parts.map((p) => p.partNumber)).toEqual([2]);
    expect(t.queue.getSnapshot().items[0]?.bytesSent).toBe(4);
    await t.finishAll();
    expect(statuses(t.queue)).toEqual(["done"]);
  });

  it("Retry starts a new session when the old one is gone", async () => {
    const t = setup();
    t.queue.add([file("a.bin", 1)], FOLDER);
    await flush();
    t.parts[0]?.reject(new ApiError(400, { failure: "invalid-response" }));
    await flush();
    t.sessions.clear();
    t.queue.retry(t.queue.getSnapshot().items[0]?.id ?? "");
    await t.finishAll();
    expect(t.api.createUpload).toHaveBeenCalledTimes(2);
    expect(statuses(t.queue)).toEqual(["done"]);
  });

  describe("Cancel while finishing", () => {
    /** Starts one file whose parts are stored, so only hash and complete remain. */
    async function finishing() {
      const t = setup();
      const gate = deferred<FileEntry>();
      t.api.completeUpload.mockImplementationOnce((id, request) => {
        t.log.push(`complete ${id} ${request.onConflict ?? ""}`);
        return gate.promise;
      });
      t.queue.add([file("a.bin", 1)], FOLDER);
      await flush();
      for (const p of t.parts) p.resolve();
      await flush();
      const id = t.queue.getSnapshot().items[0]?.id ?? "";
      return { ...t, gate, id };
    }

    it("Cancel still works while the hash is not ready", async () => {
      const t = await finishing();
      expect(t.queue.getSnapshot().items[0]).toMatchObject({
        status: "finishing",
        canCancel: true,
      });
      await t.queue.cancel(t.id);
      await flush();
      expect(t.hashes[0]?.signal.aborted).toBe(true);
      expect(t.api.completeUpload).not.toHaveBeenCalled();
      expect(t.api.cancelUpload).toHaveBeenCalledTimes(1);
      expect(statuses(t.queue)).toEqual(["cancelled"]);
    });

    it("once the complete request is sent, Cancel is hidden and does nothing", async () => {
      const t = await finishing();
      t.hashes[0]?.resolve(HEX);
      await flush();
      expect(t.api.completeUpload).toHaveBeenCalledTimes(1);
      expect(t.queue.getSnapshot().items[0]).toMatchObject({
        status: "finishing",
        canCancel: false,
      });

      await t.queue.cancel(t.id);
      expect(t.api.cancelUpload).not.toHaveBeenCalled();
      expect(statuses(t.queue)).toEqual(["finishing"]);

      // The server stored the file: the list says so.
      const session = [...t.sessions.values()][0];
      if (session === undefined) throw new Error("no session");
      t.gate.resolve(entryFor(session));
      await flush();
      expect(statuses(t.queue)).toEqual(["done"]);
      expect(t.queue.getSnapshot().items[0]?.canCancel).toBe(false);
    });

    it("Cancel in the same tick as the hash finishes sends no complete request", async () => {
      const t = await finishing();
      // The hash resolves, and Cancel runs before the queue's continuation.
      t.hashes[0]?.resolve(HEX);
      await t.queue.cancel(t.id);
      await flush();
      expect(t.api.completeUpload).not.toHaveBeenCalled();
      expect(t.api.cancelUpload).toHaveBeenCalledTimes(1);
      expect(statuses(t.queue)).toEqual(["cancelled"]);
    });

    it("offers Cancel again after a name conflict at completion", async () => {
      const t = await finishing();
      t.gate.reject(apiError(409, "name_conflict"));
      t.hashes[0]?.resolve(HEX);
      await flush();
      expect(t.queue.getSnapshot().conflict?.stage).toBe("complete");
      expect(t.queue.getSnapshot().items[0]?.canCancel).toBe(true);
      await t.queue.cancel(t.id);
      await flush();
      expect(t.queue.getSnapshot().conflict).toBeNull();
      expect(t.api.cancelUpload).toHaveBeenCalledTimes(1);
      expect(statuses(t.queue)).toEqual(["cancelled"]);
    });

    it("offers no Cancel after a complete request whose answer was lost", async () => {
      const t = await finishing();
      t.gate.reject(new ApiError(0, { failure: "network" }));
      t.hashes[0]?.resolve(HEX);
      await flush();
      expect(t.queue.getSnapshot().items[0]).toMatchObject({
        status: "failed",
        canCancel: false,
      });
      await t.queue.cancel(t.id);
      expect(t.api.cancelUpload).not.toHaveBeenCalled();
      expect(statuses(t.queue)).toEqual(["failed"]);
    });

    it("offers Cancel after a completion the server refused", async () => {
      const t = await finishing();
      t.gate.reject(apiError(413, "quota_exceeded"));
      t.hashes[0]?.resolve(HEX);
      await flush();
      expect(t.queue.getSnapshot().items[0]).toMatchObject({
        status: "failed",
        canCancel: true,
      });
      await t.queue.cancel(t.id);
      expect(t.api.cancelUpload).toHaveBeenCalledTimes(1);
    });
  });

  describe("Retry after the complete answer was lost", () => {
    /**
     * Uploads one file whose completion the server stores, but whose answer
     * never arrives.
     */
    async function lostCompletion(name = "a.bin") {
      const t = setup();
      t.api.completeUpload.mockImplementationOnce((id) => {
        t.log.push(`complete ${id}`);
        const session = t.sessions.get(id);
        if (session !== undefined) session.status = "completed";
        return Promise.reject(new ApiError(0, { failure: "network" }));
      });
      t.queue.add([file(name, 3)], FOLDER);
      await t.finishAll();
      expect(statuses(t.queue)).toEqual(["failed"]);
      return t;
    }

    it("marks the file done without sending it again", async () => {
      const t = await lostCompletion();
      expect(t.queue.getSnapshot().failedWithSession).toBe(true);
      t.log.length = 0;
      t.queue.retry(t.queue.getSnapshot().items[0]?.id ?? "");
      await t.finishAll();
      expect(t.log).toEqual([expect.stringMatching(/^get session-/)]);
      expect(t.sendPart).toHaveBeenCalledTimes(2);
      expect(t.api.createUpload).toHaveBeenCalledTimes(1);
      expect(t.api.completeUpload).toHaveBeenCalledTimes(1);
      expect(t.queue.getSnapshot().items[0]).toMatchObject({
        status: "done",
        savedAs: null,
        bytesSent: 3,
        canCancel: false,
      });
      expect(t.queue.getSnapshot().failedWithSession).toBe(false);
      expect(t.refreshed).toEqual([FOLDER]);
      expect(t.queue.getSnapshot().announcements.at(-1)?.text).toBe(
        "a.bin uploaded.",
      );
    });

    it("shows Saved as when the stored name is known to differ", async () => {
      // The server stores names in NFC; the picked name here is NFD.
      const picked = "Café.txt";
      const stored = picked.normalize("NFC");
      const t = setup();
      t.api.createUpload.mockImplementationOnce((request) => {
        const session = sessionFor(request, { name: stored });
        t.sessions.set(session.id, session);
        return Promise.resolve(session);
      });
      t.api.completeUpload.mockImplementationOnce((id) => {
        const session = t.sessions.get(id);
        if (session !== undefined) session.status = "completed";
        return Promise.reject(new ApiError(0, { failure: "network" }));
      });
      t.queue.add([file(picked, 1)], FOLDER);
      await t.finishAll();
      t.queue.retry(t.queue.getSnapshot().items[0]?.id ?? "");
      await t.finishAll();
      expect(t.queue.getSnapshot().items[0]).toMatchObject({
        status: "done",
        savedAs: stored,
      });
      expect(t.queue.getSnapshot().announcements.at(-1)?.text).toBe(
        `${stored} uploaded.`,
      );
    });

    it("shows no Saved as after Keep both, since the final name is not known", async () => {
      const t = setup();
      t.api.completeUpload.mockRejectedValueOnce(
        apiError(409, "name_conflict"),
      );
      t.queue.add([file("a.txt", 1)], FOLDER);
      await t.finishAll();
      t.api.completeUpload.mockImplementationOnce((id) => {
        const session = t.sessions.get(id);
        if (session !== undefined) session.status = "completed";
        return Promise.reject(new ApiError(0, { failure: "network" }));
      });
      t.queue.resolveConflict("rename", false);
      await t.finishAll();
      expect(statuses(t.queue)).toEqual(["failed"]);
      t.queue.retry(t.queue.getSnapshot().items[0]?.id ?? "");
      await t.finishAll();
      expect(t.queue.getSnapshot().items[0]).toMatchObject({
        status: "done",
        savedAs: null,
      });
      expect(t.api.completeUpload).toHaveBeenCalledTimes(2);
    });

    it.each(["aborted", "expired"] satisfies UploadSession["status"][])(
      "starts a new session when the old one is %s",
      async (status) => {
        const t = setup();
        t.queue.add([file("a.bin", 1)], FOLDER);
        await flush();
        t.parts[0]?.reject(new ApiError(400, { failure: "invalid-response" }));
        await flush();
        for (const session of t.sessions.values()) session.status = status;
        t.queue.retry(t.queue.getSnapshot().items[0]?.id ?? "");
        await t.finishAll();
        expect(t.api.createUpload).toHaveBeenCalledTimes(2);
        expect(statuses(t.queue)).toEqual(["done"]);
      },
    );
  });

  describe("session check", () => {
    it.each([
      ["a different size", { size: 99 }],
      [
        "a different folder",
        { folderId: "01938a6e-7a00-7000-8000-0000000000ff" },
      ],
      ["a session that is not active", { status: "completed" }],
    ] satisfies [string, Partial<UploadSession>][])(
      "fails the file on %s and sends no part",
      async (_label, overrides) => {
        const t = setup();
        t.api.createUpload.mockImplementationOnce((request) =>
          Promise.resolve(sessionFor(request, overrides)),
        );
        t.queue.add([file("a.bin", 4)], FOLDER);
        await t.finishAll();
        expect(t.sendPart).not.toHaveBeenCalled();
        expect(t.api.completeUpload).not.toHaveBeenCalled();
        expect(t.queue.getSnapshot().items[0]).toMatchObject({
          status: "failed",
          error: GENERIC_UPLOAD_MESSAGE,
        });
      },
    );

    it("fails a resumed session that does not match", async () => {
      const t = setup();
      t.queue.add([file("a.bin", 4)], FOLDER);
      await flush();
      t.parts[0]?.reject(new ApiError(400, { failure: "invalid-response" }));
      await flush();
      for (const session of t.sessions.values()) session.size = 8;
      t.parts.length = 0;
      t.sendPart.mockClear();
      t.queue.retry(t.queue.getSnapshot().items[0]?.id ?? "");
      await t.finishAll();
      expect(t.sendPart).not.toHaveBeenCalled();
      expect(t.queue.getSnapshot().items[0]).toMatchObject({
        status: "failed",
        error: GENERIC_UPLOAD_MESSAGE,
      });
    });
  });

  it("reports a failed file that still holds a session", async () => {
    const t = setup();
    t.api.createUpload.mockRejectedValueOnce(apiError(413, "quota_exceeded"));
    t.queue.add([file("a.bin", 1), file("b.bin", 1)], FOLDER);
    await flush();
    // Failed before a session existed: nothing is reserved.
    expect(t.queue.getSnapshot().items[0]?.status).toBe("failed");
    expect(t.queue.getSnapshot().failedWithSession).toBe(false);
    t.parts[0]?.reject(new ApiError(400, { failure: "invalid-response" }));
    await flush();
    expect(statuses(t.queue)).toEqual(["failed", "failed"]);
    expect(t.queue.getSnapshot().busy).toBe(false);
    expect(t.queue.getSnapshot().failedWithSession).toBe(true);
    await t.queue.cancel(t.queue.getSnapshot().items[1]?.id ?? "");
    expect(t.queue.getSnapshot().failedWithSession).toBe(false);
  });

  describe("clearFinished", () => {
    it("removes done, skipped and cancelled files; failed and unfinished ones stay", async () => {
      const t = setup();
      t.api.createUpload
        .mockRejectedValueOnce(apiError(409, "name_conflict"))
        .mockRejectedValueOnce(apiError(413, "quota_exceeded"));
      t.queue.add(
        [
          file("skipped.txt", 1),
          file("failed.txt", 1),
          file("done.txt", 1),
          file("uploading.txt", 4),
          file("waiting.txt", 1),
          file("cancelled.txt", 1),
        ],
        FOLDER,
      );
      await flush();
      await t.queue.cancel(t.queue.getSnapshot().items[5]?.id ?? "");
      t.queue.resolveConflict("skip", false);
      await flush();
      // done.txt: its one part and its hash.
      for (const p of t.parts.splice(0)) p.resolve();
      t.hashes[0]?.resolve(HEX);
      await flush();
      expect(statuses(t.queue)).toEqual([
        "skipped",
        "failed",
        "done",
        "uploading",
        "waiting",
        "cancelled",
      ]);

      const listener = vi.fn();
      const unsubscribe = t.queue.subscribe(listener);
      t.queue.clearFinished();
      expect(listener).toHaveBeenCalledTimes(1);
      expect(t.queue.getSnapshot().items.map((i) => i.name)).toEqual([
        "failed.txt",
        "uploading.txt",
        "waiting.txt",
      ]);
      // The live region keeps what it said.
      expect(t.queue.getSnapshot().announcements.map((a) => a.text)).toEqual([
        `failed.txt failed: ${QUOTA_EXCEEDED_MESSAGE}`,
        "done.txt uploaded.",
      ]);

      // Nothing more to clear: no change, no call.
      const snapshot = t.queue.getSnapshot();
      t.queue.clearFinished();
      expect(listener).toHaveBeenCalledTimes(1);
      expect(t.queue.getSnapshot()).toBe(snapshot);
      unsubscribe();

      // The queue goes on with the files that stayed.
      await t.finishAll();
      expect(statuses(t.queue)).toEqual(["failed", "done", "done"]);
    });

    it("empties the list when every file is finished", async () => {
      const t = setup();
      t.queue.add([file("a.txt", 1), file("b.txt", 1)], FOLDER);
      await t.finishAll();
      t.queue.clearFinished();
      expect(t.queue.getSnapshot().items).toEqual([]);
      expect(t.queue.getSnapshot().busy).toBe(false);
    });
  });

  it("gives a new snapshot object only on change", () => {
    const t = setup();
    const first = t.queue.getSnapshot();
    expect(t.queue.getSnapshot()).toBe(first);
    const listener = vi.fn();
    const unsubscribe = t.queue.subscribe(listener);
    t.queue.add([file("a.bin", 1)], FOLDER);
    expect(listener).toHaveBeenCalled();
    expect(t.queue.getSnapshot()).not.toBe(first);
    unsubscribe();
  });
});
