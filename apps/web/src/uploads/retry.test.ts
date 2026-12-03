import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import {
  backoffDelay,
  isRetryable,
  MAX_RETRIES,
  MAX_RETRY_AFTER_MS,
  parseRetryAfter,
  RETRY_DELAYS_MS,
  retryDelay,
  sleep,
  untilAborted,
  withRetry,
} from "./retry";

const network = (): ApiError => new ApiError(0, { failure: "network" });
const status = (code: number): ApiError =>
  new ApiError(code, { failure: "invalid-response" });
const notActive = (): ApiError =>
  new ApiError(409, {
    code: "upload_not_active",
    serverMessage: "Not active.",
  });

describe("isRetryable", () => {
  it.each([
    ["a network failure", network(), true],
    ["500", status(500), true],
    ["503", status(503), true],
    ["429", status(429), true],
    ["409 upload_not_active", notActive(), false],
    ["400", status(400), false],
    ["404", status(404), false],
    ["a plain Error", new Error("x"), false],
  ])("%s: %s", (_label, error, expected) => {
    expect(isRetryable(error)).toBe(expected);
  });
});

describe("backoffDelay", () => {
  it("doubles from 1 s to 16 s without jitter", () => {
    expect([0, 1, 2, 3, 4].map((n) => backoffDelay(n, () => 0))).toEqual([
      1000, 2000, 4000, 8000, 16000,
    ]);
  });

  it("adds at most 20% jitter", () => {
    expect(backoffDelay(0, () => 0.999)).toBeLessThanOrEqual(1200);
    expect(backoffDelay(4, () => 0.5)).toBe(17600);
  });
});

describe("parseRetryAfter", () => {
  const now = Date.parse("Wed, 02 Dec 2026 10:00:00 GMT");

  it.each([
    ["seconds", "5", 5000],
    ["zero", "0", 0],
    ["seconds with spaces", " 3 ", 3000],
    ["seconds above the cap", "3600", MAX_RETRY_AFTER_MS],
    ["an HTTP date", "Wed, 02 Dec 2026 10:00:30 GMT", 30_000],
    ["a date in the past", "Wed, 02 Dec 2026 09:00:00 GMT", 0],
    ["a date beyond the cap", "Thu, 03 Dec 2026 10:00:00 GMT", 60_000],
  ])("reads %s", (_label, value, expected) => {
    expect(parseRetryAfter(value, now)).toBe(expected);
  });

  it.each([null, "", "soon", "-5", "1.5"])("ignores %j", (value) => {
    expect(parseRetryAfter(value, now)).toBeUndefined();
  });
});

describe("retryDelay", () => {
  const tooMany = (retryAfterMs?: number): ApiError =>
    new ApiError(429, { failure: "invalid-response" }, { retryAfterMs });

  it("uses Retry-After on a 429 instead of the backoff", () => {
    expect(retryDelay(tooMany(30_000), 0, () => 0)).toBe(30_000);
    expect(retryDelay(tooMany(0), 3, () => 0)).toBe(0);
  });

  it("caps Retry-After at 60 s", () => {
    expect(retryDelay(tooMany(600_000), 0, () => 0)).toBe(60_000);
  });

  it("falls back to the backoff without Retry-After, or for other statuses", () => {
    expect(retryDelay(tooMany(), 2, () => 0)).toBe(4000);
    expect(
      retryDelay(
        new ApiError(503, { failure: "invalid-response" }, { retryAfterMs: 1 }),
        2,
        () => 0,
      ),
    ).toBe(4000);
    expect(retryDelay(network(), 0, () => 0)).toBe(1000);
  });
});

describe("withRetry with fake timers", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("retries 5 times with 1, 2, 4, 8 and 16 s waits, then gives up", async () => {
    const controller = new AbortController();
    const attempts: number[] = [];
    const result = withRetry(
      () => {
        attempts.push(Date.now());
        return Promise.reject(network());
      },
      { signal: controller.signal, random: () => 0 },
    );
    const settled = result.catch((error: unknown) => error);

    await vi.advanceTimersByTimeAsync(31_000);
    expect(await settled).toBeInstanceOf(ApiError);
    expect(attempts).toHaveLength(MAX_RETRIES + 1);
    const start = attempts[0] ?? 0;
    expect(attempts.map((t) => t - start)).toEqual([
      0, 1000, 3000, 7000, 15000, 31000,
    ]);
    expect(RETRY_DELAYS_MS).toEqual([1000, 2000, 4000, 8000, 16000]);
  });

  it("does not wait before the delay is over", async () => {
    const controller = new AbortController();
    let attempts = 0;
    const result = withRetry(
      () => {
        attempts++;
        return attempts < 3
          ? Promise.reject(status(502))
          : Promise.resolve("ok");
      },
      { signal: controller.signal, random: () => 0 },
    );
    await vi.advanceTimersByTimeAsync(999);
    expect(attempts).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(attempts).toBe(2);
    await vi.advanceTimersByTimeAsync(2000);
    await expect(result).resolves.toBe("ok");
    expect(attempts).toBe(3);
  });

  it("waits for the server's Retry-After after a 429", async () => {
    const controller = new AbortController();
    let attempts = 0;
    const result = withRetry(
      () => {
        attempts++;
        return attempts < 2
          ? Promise.reject(
              new ApiError(
                429,
                { failure: "invalid-response" },
                { retryAfterMs: 10_000 },
              ),
            )
          : Promise.resolve("ok");
      },
      { signal: controller.signal, random: () => 0 },
    );
    // The backoff alone would retry after 1 s.
    await vi.advanceTimersByTimeAsync(9_999);
    expect(attempts).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toBe("ok");
    expect(attempts).toBe(2);
  });

  it("stops at once on 409 upload_not_active", async () => {
    const controller = new AbortController();
    let attempts = 0;
    const result = withRetry(
      () => {
        attempts++;
        return Promise.reject(notActive());
      },
      { signal: controller.signal },
    );
    await expect(result).rejects.toMatchObject({ code: "upload_not_active" });
    expect(attempts).toBe(1);
  });

  it("stops waiting when the signal aborts", async () => {
    const controller = new AbortController();
    let attempts = 0;
    const result = withRetry(
      () => {
        attempts++;
        return Promise.reject(network());
      },
      { signal: controller.signal, random: () => 0 },
    );
    const settled = result.catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(500);
    controller.abort();
    const error = await settled;
    expect(error).toBeInstanceOf(DOMException);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(attempts).toBe(1);
  });
});

describe("sleep", () => {
  it("rejects at once with an aborted signal", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(sleep(10, controller.signal)).rejects.toBeInstanceOf(
      DOMException,
    );
  });
});

describe("untilAborted", () => {
  it("resolves with the promise's value", async () => {
    const controller = new AbortController();
    await expect(
      untilAborted(Promise.resolve(7), controller.signal),
    ).resolves.toBe(7);
  });

  it("passes the promise's error on", async () => {
    const controller = new AbortController();
    const error = network();
    await expect(
      untilAborted(Promise.reject(error), controller.signal),
    ).rejects.toBe(error);
  });

  it("rejects as soon as the signal aborts, while the promise still runs", async () => {
    const controller = new AbortController();
    let finish: (value: number) => void = () => undefined;
    const work = new Promise<number>((resolve) => {
      finish = resolve;
    });
    const waiting = untilAborted(work, controller.signal);
    controller.abort();
    await expect(waiting).rejects.toBeInstanceOf(DOMException);
    finish(3);
    await expect(work).resolves.toBe(3);
  });

  it("rejects at once on a signal that already aborted", async () => {
    await expect(
      untilAborted(Promise.resolve(1), AbortSignal.abort()),
    ).rejects.toBeInstanceOf(DOMException);
  });
});
