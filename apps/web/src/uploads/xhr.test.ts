import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import {
  PART_STALL_TIMEOUT_MS,
  sendPartWith,
  type SendPartWithOptions,
  type XhrLike,
} from "./xhr";

/** A scripted stand-in for XMLHttpRequest. */
class FakeXhr implements XhrLike {
  method = "";
  url = "";
  readonly headers = new Map<string, string>();
  body: Blob | undefined;
  aborted = false;
  status = 0;
  responseText = "";
  readonly responseHeaders = new Map<string, string>();
  private readonly events = new EventTarget();
  private readonly progressListeners: ((event: { loaded: number }) => void)[] =
    [];
  readonly upload = {
    addEventListener: (
      _type: "progress",
      listener: (event: { loaded: number }) => void,
    ) => {
      this.progressListeners.push(listener);
    },
  };

  open(method: string, url: string): void {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(name: string, value: string): void {
    this.headers.set(name, value);
  }
  send(body: Blob): void {
    this.body = body;
  }
  abort(): void {
    this.aborted = true;
    this.events.dispatchEvent(new Event("abort"));
  }
  getResponseHeader(name: string): string | null {
    return this.responseHeaders.get(name.toLowerCase()) ?? null;
  }
  addEventListener(type: string, listener: () => void): void {
    this.events.addEventListener(type, listener);
  }

  /** Reports upload progress. */
  progress(loaded: number): void {
    for (const listener of this.progressListeners) listener({ loaded });
  }
  /** Finishes with a status and body. */
  respond(status: number, body: unknown): void {
    this.status = status;
    this.responseText = typeof body === "string" ? body : JSON.stringify(body);
    this.events.dispatchEvent(new Event("load"));
  }
  /** Fails like a dropped connection. */
  fail(): void {
    this.events.dispatchEvent(new Event("error"));
  }
}

/** Starts one part upload with a fresh fake. */
function start(
  signal = new AbortController().signal,
  options: SendPartWithOptions = {},
) {
  const xhr = new FakeXhr();
  const progress: number[] = [];
  const body = new Blob(["hello"]);
  const result = sendPartWith(() => xhr, options)("upload-id", 2, body, {
    signal,
    onProgress: (loaded) => progress.push(loaded),
  });
  return { xhr, progress, body, result };
}

describe("sendPart", () => {
  it("PUTs the raw bytes to the part URL and resolves with the stored part", async () => {
    const { xhr, body, progress, result } = start();
    expect(xhr.method).toBe("PUT");
    expect(xhr.url).toBe("/api/uploads/upload-id/parts/2");
    expect(xhr.headers.get("Content-Type")).toBe("application/octet-stream");
    expect(xhr.body).toBe(body);
    xhr.progress(2);
    xhr.progress(5);
    xhr.respond(200, { partNumber: 2, size: 5 });
    await expect(result).resolves.toEqual({ partNumber: 2, size: 5 });
    expect(progress).toEqual([2, 5]);
  });

  it("rejects with the parsed error body", async () => {
    const { xhr, result } = start();
    xhr.respond(409, {
      error: { code: "upload_not_active", message: "Gone." },
    });
    await expect(result).rejects.toMatchObject({
      status: 409,
      code: "upload_not_active",
    });
  });

  it("rejects a 200 whose body is not an UploadedPart", async () => {
    const { xhr, result } = start();
    xhr.respond(200, "<html>");
    await expect(result).rejects.toMatchObject({
      status: 200,
      failure: "invalid-response",
    });
  });

  it("rejects a 502 without a JSON body as an invalid response", async () => {
    const { xhr, result } = start();
    xhr.respond(502, "Bad gateway");
    const error: unknown = await result.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 502, code: undefined });
  });

  it("rejects a network failure with status 0", async () => {
    const { xhr, result } = start();
    xhr.fail();
    await expect(result).rejects.toMatchObject({
      status: 0,
      failure: "network",
    });
  });

  it("aborts the request when the signal aborts", async () => {
    const controller = new AbortController();
    const { xhr, result } = start(controller.signal);
    controller.abort();
    await expect(result).rejects.toBeInstanceOf(DOMException);
    expect(xhr.aborted).toBe(true);
  });

  it("keeps the server's Retry-After in seconds on a 429", async () => {
    const { xhr, result } = start();
    xhr.responseHeaders.set("retry-after", "7");
    xhr.respond(429, "Too many requests");
    await expect(result).rejects.toMatchObject({
      status: 429,
      retryAfterMs: 7000,
    });
  });

  it("reads a Retry-After HTTP date against the clock", async () => {
    const now = Date.parse("Wed, 02 Dec 2026 10:00:00 GMT");
    const { xhr, result } = start(new AbortController().signal, {
      now: () => now,
    });
    xhr.responseHeaders.set("retry-after", "Wed, 02 Dec 2026 10:00:12 GMT");
    xhr.respond(429, { error: { code: "internal", message: "Slow down." } });
    await expect(result).rejects.toMatchObject({
      status: 429,
      retryAfterMs: 12_000,
    });
  });

  it("has no Retry-After wait when the header is missing", async () => {
    const { xhr, result } = start();
    xhr.respond(429, "Too many requests");
    await expect(result).rejects.toMatchObject({ retryAfterMs: undefined });
  });
});

describe("sendPart stall watchdog", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits 60 s by default", async () => {
    expect(PART_STALL_TIMEOUT_MS).toBe(60_000);
    const { xhr, result } = start();
    const settled = result.catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(xhr.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(xhr.aborted).toBe(true);
    expect(await settled).toMatchObject({ status: 0, failure: "network" });
  });

  it("aborts a part with no progress for the stall time, as a network error", async () => {
    const { xhr, result } = start(new AbortController().signal, {
      stallTimeoutMs: 1000,
    });
    const settled = result.catch((error: unknown) => error);
    xhr.progress(1);
    await vi.advanceTimersByTimeAsync(999);
    expect(xhr.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(xhr.aborted).toBe(true);
    const error = await settled;
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 0, failure: "network" });
  });

  it("restarts the stall time on each progress event", async () => {
    const { xhr, progress, result } = start(new AbortController().signal, {
      stallTimeoutMs: 1000,
    });
    // Slow but moving: 10 s in all, never 1 s without progress.
    for (let i = 1; i <= 20; i++) {
      await vi.advanceTimersByTimeAsync(900);
      xhr.progress(i);
    }
    expect(xhr.aborted).toBe(false);
    expect(progress).toHaveLength(20);
    xhr.respond(200, { partNumber: 2, size: 5 });
    await expect(result).resolves.toEqual({ partNumber: 2, size: 5 });
    // The finished part leaves no timer behind.
    await vi.advanceTimersByTimeAsync(5000);
    expect(xhr.aborted).toBe(false);
  });
});
