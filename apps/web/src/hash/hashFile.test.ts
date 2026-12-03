import { describe, expect, it } from "vitest";
import { HashError, hashFileWith } from "./hashFile";
import { hashRequestSchema } from "./messages";

const HEX = "af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262";

/** A stand-in for the hash worker that records requests and replays scripted replies. */
class FakeWorker extends EventTarget {
  /** Messages the page posted. */
  readonly requests: unknown[] = [];
  /** Whether the page terminated the worker. */
  terminated = false;

  /** @param message A message from the page. */
  postMessage(message: unknown): void {
    this.requests.push(message);
  }

  /** Stops the fake worker. */
  terminate(): void {
    this.terminated = true;
  }

  /** @param data A message from the worker to the page. */
  reply(data: unknown): void {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }
}

/**
 * Starts hashFileWith with a fake worker.
 * @param blob The blob to hash.
 * @param options Options passed through.
 * @returns The worker and the hash promise.
 */
function start(
  blob: Blob,
  options: Parameters<typeof hashFileWith>[2] = {},
): { worker: FakeWorker; result: Promise<string> } {
  const worker = new FakeWorker();
  const result = hashFileWith(() => worker, blob, options);
  return { worker, result };
}

describe("hashFile", () => {
  it("sends the blob and resolves with the digest", async () => {
    const blob = new Blob(["hello"]);
    const { worker, result } = start(blob);
    expect(worker.requests).toHaveLength(1);
    expect(hashRequestSchema.parse(worker.requests[0]).blob).toBe(blob);
    worker.reply({ type: "done", hex: HEX });
    await expect(result).resolves.toBe(HEX);
    expect(worker.terminated).toBe(true);
  });

  it("forwards progress with the blob size", async () => {
    const blob = new Blob([new Uint8Array(100)]);
    const reports: [number, number][] = [];
    const { worker, result } = start(blob, {
      onProgress: (bytes, total) => reports.push([bytes, total]),
    });
    worker.reply({ type: "progress", bytesHashed: 40 });
    worker.reply({ type: "progress", bytesHashed: 80 });
    worker.reply({ type: "done", hex: HEX });
    await result;
    expect(reports).toEqual([
      [40, 100],
      [80, 100],
    ]);
  });

  it("rejects with a HashError when the worker reports an error", async () => {
    const { worker, result } = start(new Blob([]));
    worker.reply({ type: "error", message: "read failed" });
    await expect(result).rejects.toEqual(new HashError("read failed"));
    expect(worker.terminated).toBe(true);
  });

  it("rejects a message that does not match the protocol", async () => {
    const { worker, result } = start(new Blob([]));
    worker.reply({ type: "done", hex: "not-hex" });
    await expect(result).rejects.toBeInstanceOf(HashError);
    expect(worker.terminated).toBe(true);
  });

  it("rejects when the worker fails to load", async () => {
    const { worker, result } = start(new Blob([]));
    worker.dispatchEvent(new Event("error"));
    await expect(result).rejects.toBeInstanceOf(HashError);
  });

  it("terminates the worker on abort and ignores later messages", async () => {
    const controller = new AbortController();
    const progress: number[] = [];
    const { worker, result } = start(new Blob([]), {
      signal: controller.signal,
      onProgress: (bytes) => progress.push(bytes),
    });
    const reason = new Error("user cancelled");
    controller.abort(reason);
    await expect(result).rejects.toBe(reason);
    expect(worker.terminated).toBe(true);
    worker.reply({ type: "progress", bytesHashed: 1 });
    expect(progress).toEqual([]);
  });

  it("rejects at once with an AbortError when already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    let created = false;
    const result = hashFileWith(
      () => {
        created = true;
        return new FakeWorker();
      },
      new Blob([]),
      { signal: controller.signal },
    );
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    expect(created).toBe(false);
  });
});
