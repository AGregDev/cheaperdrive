// BLAKE3 for the browser: the cheaperdrive-hash crate built to WebAssembly by
// `just wasm` (crates/hash-wasm). The CLI uses the same crate, so both
// clients compute the same digests.

import init, { Blake3Hasher, blake3Hex, initSync } from "./generated/blake3.js";
import wasmUrl from "./generated/blake3_bg.wasm?url";

export { Blake3Hasher, blake3Hex };

/** Default interval for {@link hashBlob} progress reports: 8 MiB. */
export const PROGRESS_INTERVAL_BYTES = 8 * 1024 * 1024;

let loading: Promise<void> | undefined;

/**
 * Fetches and instantiates the WebAssembly module, once per page or worker.
 *
 * Call it (and await it) before using {@link Blake3Hasher} or
 * {@link blake3Hex}. Later calls return the same promise; after a failure the
 * next call tries again.
 * @returns A promise that resolves when the module is ready.
 */
export function loadBlake3(): Promise<void> {
  loading ??= init({ module_or_path: wasmUrl }).then(
    () => undefined,
    (error: unknown) => {
      loading = undefined;
      throw error;
    },
  );
  return loading;
}

/**
 * Instantiates the module synchronously from its bytes.
 *
 * For Node (vitest), where the module cannot be fetched by URL: read
 * `generated/blake3_bg.wasm` from disk and pass its bytes here.
 * @param bytes The contents of `blake3_bg.wasm`.
 */
export function loadBlake3Sync(bytes: BufferSource): void {
  initSync({ module: bytes });
  loading = Promise.resolve();
}

/** Options for {@link hashBlob}. */
export interface HashBlobOptions {
  /** Called with the number of bytes hashed so far, about every `progressIntervalBytes`. */
  onProgress?: (bytesHashed: number) => void;
  /** Bytes between progress reports. Defaults to {@link PROGRESS_INTERVAL_BYTES}. */
  progressIntervalBytes?: number;
}

/**
 * Streams a blob through BLAKE3 without holding it in memory as a whole.
 *
 * The module must be loaded first ({@link loadBlake3} or {@link loadBlake3Sync}).
 * @param blob The blob or file to hash.
 * @param options Progress callback and interval.
 * @returns The digest as 64 lowercase hex characters.
 */
export async function hashBlob(
  blob: Blob,
  options: HashBlobOptions = {},
): Promise<string> {
  const { onProgress, progressIntervalBytes = PROGRESS_INTERVAL_BYTES } =
    options;
  const hasher = new Blake3Hasher();
  const reader = blob.stream().getReader();
  try {
    let bytesHashed = 0;
    let nextReport = progressIntervalBytes;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      hasher.update(value);
      bytesHashed += value.byteLength;
      if (bytesHashed >= nextReport) {
        onProgress?.(bytesHashed);
        nextReport = bytesHashed + progressIntervalBytes;
      }
    }
    return hasher.finalizeHex();
  } finally {
    reader.releaseLock();
    hasher.free();
  }
}
