// Main-thread API for hashing a file: the work runs in hash.worker.ts, so the
// page stays responsive while large files are hashed.

import { type HashRequest, hashWorkerMessageSchema } from "./messages";

/** Why hashing a file failed. */
export class HashError extends Error {
  /** @param message What went wrong, for people. */
  constructor(message: string) {
    super(message);
    this.name = "HashError";
  }
}

/** Options for {@link hashFile}. */
export interface HashFileOptions {
  /** Called about every 8 MiB with the bytes hashed so far and the blob's size. */
  onProgress?: (bytesHashed: number, totalBytes: number) => void;
  /** Aborting it stops the worker and rejects with the signal's reason. */
  signal?: AbortSignal;
}

/** The parts of a `Worker` that {@link hashFileWith} uses. */
export type HashWorker = Pick<
  Worker,
  "addEventListener" | "postMessage" | "terminate"
>;

/**
 * Starts the hash worker.
 * @returns A new module worker running hash.worker.ts.
 */
function startWorker(): HashWorker {
  // Vite bundles the worker because of this exact `new Worker(new URL(...))` form.
  return new Worker(new URL("./hash.worker.ts", import.meta.url), {
    type: "module",
  });
}

/**
 * Hashes a blob or file with BLAKE3 in a Web Worker.
 * @param blob The blob or file to hash.
 * @param options Progress callback and abort signal.
 * @returns The digest as 64 lowercase hex characters.
 */
export function hashFile(
  blob: Blob,
  options: HashFileOptions = {},
): Promise<string> {
  return hashFileWith(startWorker, blob, options);
}

/**
 * {@link hashFile} with the worker factory injected, for tests.
 * @param createWorker Starts a worker that speaks the protocol in messages.ts.
 * @param blob The blob or file to hash.
 * @param options Progress callback and abort signal.
 * @returns The digest as 64 lowercase hex characters.
 */
export function hashFileWith(
  createWorker: () => HashWorker,
  blob: Blob,
  options: HashFileOptions = {},
): Promise<string> {
  const { onProgress, signal } = options;
  return new Promise<string>((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(abortReason(signal));
      return;
    }
    const worker = createWorker();
    let settled = false;

    const settle = (finish: () => void): void => {
      if (settled) return;
      settled = true;
      worker.terminate();
      signal?.removeEventListener("abort", onAbort);
      finish();
    };
    const fail = (message: string): void => {
      settle(() => {
        reject(new HashError(message));
      });
    };
    function onAbort(): void {
      if (signal === undefined) return;
      const reason = abortReason(signal);
      settle(() => {
        reject(reason);
      });
    }

    signal?.addEventListener("abort", onAbort, { once: true });
    worker.addEventListener("message", (event: MessageEvent) => {
      const parsed = hashWorkerMessageSchema.safeParse(event.data);
      if (!parsed.success) {
        fail("The hash worker sent an invalid message.");
        return;
      }
      const message = parsed.data;
      switch (message.type) {
        case "progress":
          if (!settled) onProgress?.(message.bytesHashed, blob.size);
          break;
        case "done":
          settle(() => {
            resolve(message.hex);
          });
          break;
        case "error":
          fail(message.message);
          break;
      }
    });
    worker.addEventListener("error", (event: ErrorEvent) => {
      fail(event.message || "The hash worker failed.");
    });
    worker.addEventListener("messageerror", () => {
      fail("The hash worker sent a message that could not be read.");
    });

    const request: HashRequest = { type: "hash", blob };
    worker.postMessage(request);
  });
}

/**
 * The error to reject with when `signal` is aborted.
 * @param signal An aborted signal.
 * @returns The signal's reason if it is an Error, else an `AbortError`.
 */
function abortReason(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  return reason instanceof Error
    ? reason
    : new DOMException("Hashing was aborted.", "AbortError");
}
