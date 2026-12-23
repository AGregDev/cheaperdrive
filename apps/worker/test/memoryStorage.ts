/** An in-memory bucket for tests, with hooks to make calls fail. */
import type { ObjectInfo, StorageAdapter, StoredPart } from "../src/storage";

/** A fake bucket and what happened to it. */
export interface MemoryBucket {
  adapter: StorageAdapter;
  objects: Map<string, Uint8Array>;
  /** Operation names in call order, for example `put files/a`. */
  calls: string[];
  /** Multipart uploads neither completed nor cancelled. */
  uploads: Map<string, Map<number, Uint8Array>>;
  /** Runs before each operation; throw to make it fail. */
  before: (operation: string, key: string) => void | Promise<void>;
}

async function read(body: ReadableStream | null): Promise<Uint8Array> {
  return new Uint8Array(await new Response(body).arrayBuffer());
}

/** Creates an empty bucket. */
export function memoryBucket(): MemoryBucket {
  const objects = new Map<string, Uint8Array>();
  const uploads = new Map<string, Map<number, Uint8Array>>();
  const calls: string[] = [];
  let nextUpload = 0;
  const info = (key: string, bytes: Uint8Array): ObjectInfo => ({
    key,
    size: bytes.length,
    etag: `etag-${String(bytes.length)}`,
  });
  const step = async (operation: string, key: string) => {
    calls.push(`${operation} ${key}`);
    await bucket.before(operation, key);
  };
  const parts = (uploadId: string) => {
    const found = uploads.get(uploadId);
    if (found === undefined) {
      throw new Error("NoSuchUpload");
    }
    return found;
  };
  const bucket: MemoryBucket = {
    objects,
    uploads,
    calls,
    before: () => undefined,
    adapter: {
      async get(key, range) {
        await step("get", key);
        const bytes = objects.get(key);
        if (bytes === undefined) {
          return null;
        }
        const slice =
          range === undefined
            ? bytes
            : bytes.slice(range.offset, range.offset + range.length);
        return { ...info(key, bytes), body: new Blob([slice]).stream() };
      },
      async head(key) {
        await step("head", key);
        const bytes = objects.get(key);
        return bytes === undefined ? null : info(key, bytes);
      },
      async put(key, body) {
        const bytes = await read(body);
        await step("put", key);
        objects.set(key, bytes);
        return info(key, bytes);
      },
      async delete(keys) {
        await step("delete", keys.join(","));
        for (const key of keys) {
          objects.delete(key);
        }
      },
      list: () => Promise.reject(new Error("not used")),
      async createMultipart(key) {
        await step("create", key);
        nextUpload += 1;
        const uploadId = `upload-${String(nextUpload)}`;
        uploads.set(uploadId, new Map());
        return uploadId;
      },
      async uploadPart(key, uploadId, partNumber, body) {
        const bytes = await read(body);
        await step("part", key);
        parts(uploadId).set(partNumber, bytes);
        return { partNumber, etag: `part-${String(partNumber)}` };
      },
      async completeMultipart(key, uploadId, list: readonly StoredPart[]) {
        await step("complete", key);
        const stored = parts(uploadId);
        const bytes = await read(
          new Blob(
            list.map((part) => stored.get(part.partNumber) ?? new Uint8Array()),
          ).stream(),
        );
        uploads.delete(uploadId);
        objects.set(key, bytes);
        return info(key, bytes);
      },
      async abortMultipart(key, uploadId) {
        await step("abort", key);
        uploads.delete(uploadId);
      },
    },
  };
  return bucket;
}
