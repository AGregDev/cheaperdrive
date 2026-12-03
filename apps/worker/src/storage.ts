/**
 * The storage backend interface (ADR 0005) and its R2 implementation.
 *
 * Every byte passes through the Worker as a stream; nothing here buffers a
 * whole object. Uploads need a known length, so bodies are piped through a
 * `FixedLengthStream`, which also fails the write when the stream ends early
 * or runs long. The S3-compatible adapter (slice 3) implements the same
 * interface.
 */

/** A byte range of an object: `length` bytes from `offset`. */
export interface ByteRange {
  offset: number;
  length: number;
}

/** What the backend reports about a stored object. */
export interface ObjectInfo {
  key: string;
  /** Size of the whole object in bytes, also for a ranged `get`. */
  size: number;
  /** The backend's ETag, without quotes. */
  etag: string;
}

/** A stored object's info plus a stream of its bytes (or of the range asked for). */
export interface StoredObject extends ObjectInfo {
  body: ReadableStream;
}

/** A part of a multipart upload, as the backend acknowledged it. */
export interface StoredPart {
  partNumber: number;
  etag: string;
}

/** One page of {@link StorageAdapter.list}. */
export interface ObjectPage {
  objects: ObjectInfo[];
  /** Pass to the next call; `undefined` on the last page. */
  cursor: string | undefined;
}

/** A bucket, seen by the Worker. Keys follow ADR 0006. */
export interface StorageAdapter {
  /** Streams an object, or only `range` of it. `null` when the key does not exist. */
  get(key: string, range?: ByteRange): Promise<StoredObject | null>;
  /** The object's info without its bytes. `null` when the key does not exist. */
  head(key: string): Promise<ObjectInfo | null>;
  /** Stores `length` bytes from `body` under `key` in one request. */
  put(
    key: string,
    body: ReadableStream<Uint8Array> | null,
    length: number,
  ): Promise<ObjectInfo>;
  /** Deletes up to 1,000 keys. Missing keys are not an error. */
  delete(keys: readonly string[]): Promise<void>;
  /** Lists keys that start with `prefix`, one page at a time. */
  list(prefix: string, cursor?: string): Promise<ObjectPage>;
  /** Starts a multipart upload and returns the backend's upload id. */
  createMultipart(key: string): Promise<string>;
  /** Stores one part of `length` bytes. Sending a part number again replaces it. */
  uploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
    body: ReadableStream<Uint8Array>,
    length: number,
  ): Promise<StoredPart>;
  /** Joins the parts, in part-number order, into the final object. */
  completeMultipart(
    key: string,
    uploadId: string,
    parts: readonly StoredPart[],
  ): Promise<ObjectInfo>;
  /** Cancels a multipart upload and frees its parts. */
  abortMultipart(key: string, uploadId: string): Promise<void>;
}

/**
 * Pipes `body` through a `FixedLengthStream`, so the backend sees a stream
 * of known length. A short or long body makes the write fail.
 */
function withLength(
  body: ReadableStream<Uint8Array>,
  length: number,
): ReadableStream<Uint8Array> {
  const { readable, writable } = new FixedLengthStream(length);
  // A failed pipe errors `readable`, which fails the backend call that reads
  // it; the rejection itself carries nothing more.
  body.pipeTo(writable).catch(() => undefined);
  return readable;
}

function info(object: R2Object): ObjectInfo {
  return { key: object.key, size: object.size, etag: object.etag };
}

/** The {@link StorageAdapter} for an R2 bucket binding. */
export function r2Storage(bucket: R2Bucket): StorageAdapter {
  return {
    async get(key, range) {
      const object = await bucket.get(
        key,
        range === undefined ? undefined : { range },
      );
      if (object === null) {
        return null;
      }
      return { ...info(object), body: object.body };
    },

    async head(key) {
      const object = await bucket.head(key);
      return object === null ? null : info(object);
    },

    async put(key, body, length) {
      const value =
        length === 0 || body === null
          ? new Uint8Array(0)
          : withLength(body, length);
      const object = await bucket.put(key, value);
      // put returns null only when an onlyIf condition fails; none is set.
      if (object === null) {
        throw new Error("storage: R2 put returned no object");
      }
      return info(object);
    },

    async delete(keys) {
      if (keys.length > 0) {
        await bucket.delete([...keys]);
      }
    },

    async list(prefix, cursor) {
      const page = await bucket.list(
        cursor === undefined ? { prefix } : { prefix, cursor },
      );
      return {
        objects: page.objects.map(info),
        cursor: page.truncated ? page.cursor : undefined,
      };
    },

    async createMultipart(key) {
      const upload = await bucket.createMultipartUpload(key);
      return upload.uploadId;
    },

    async uploadPart(key, uploadId, partNumber, body, length) {
      const upload = bucket.resumeMultipartUpload(key, uploadId);
      const part = await upload.uploadPart(
        partNumber,
        withLength(body, length),
      );
      return { partNumber: part.partNumber, etag: part.etag };
    },

    async completeMultipart(key, uploadId, parts) {
      const upload = bucket.resumeMultipartUpload(key, uploadId);
      return info(await upload.complete([...parts]));
    },

    async abortMultipart(key, uploadId) {
      await bucket.resumeMultipartUpload(key, uploadId).abort();
    },
  };
}

/**
 * The storage backend for this request. Slice 2 always uses the R2 binding;
 * slice 3 reads the active row of `storage_settings` here.
 */
export function storageFor(env: Env): StorageAdapter {
  return r2Storage(env.BUCKET);
}
