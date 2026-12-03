// Retrying a part upload after a transient failure, with exponential backoff.

import { ApiError } from "../api/client";

/** Retries after the first failure: up to 5, so 6 attempts in all. */
export const MAX_RETRIES = 5;

/** Base delays before each retry, in milliseconds: 1, 2, 4, 8 and 16 s. */
export const RETRY_DELAYS_MS: readonly number[] = [
  1000, 2000, 4000, 8000, 16000,
];

/** Up to this share of the base delay is added as random jitter. */
export const JITTER_RATIO = 0.2;

/** The longest `Retry-After` wait honoured, in milliseconds: 60 s. */
export const MAX_RETRY_AFTER_MS = 60_000;

/**
 * Reads a `Retry-After` header: a number of seconds, or an HTTP date.
 * @param value The header value, or null when there is none.
 * @param now The current time in milliseconds since the epoch.
 * @returns The wait in milliseconds, at most {@link MAX_RETRY_AFTER_MS} and
 *   never negative; undefined when the header is missing or unreadable.
 */
export function parseRetryAfter(
  value: string | null,
  now: number,
): number | undefined {
  if (value === null) return undefined;
  const text = value.trim();
  let ms: number;
  if (/^\d+$/.test(text)) {
    ms = Number(text) * 1000;
  } else {
    // An HTTP date always names its day and month. `Date.parse` alone
    // would also take strings such as "-5" or "1.5".
    if (!/[a-z]/i.test(text)) return undefined;
    const date = Date.parse(text);
    if (Number.isNaN(date)) return undefined;
    ms = date - now;
  }
  return Math.min(Math.max(ms, 0), MAX_RETRY_AFTER_MS);
}

/**
 * Waits for `ms` milliseconds, or rejects as soon as `signal` aborts.
 * @param ms The delay.
 * @param signal Aborts the wait.
 * @returns A promise that resolves after the delay.
 */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(abortError(signal));
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      if (signal !== undefined) reject(abortError(signal));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Waits for `promise`, but rejects as soon as `signal` aborts. The promise
 * itself keeps running; the caller handles what it settles to later.
 * @param promise The work to wait for.
 * @param signal Stops the wait.
 * @returns What `promise` resolves to, unless the signal aborts first.
 */
export function untilAborted<T>(
  promise: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  if (signal.aborted) return Promise.reject(abortError(signal));
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      reject(abortError(signal));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

/**
 * The error to reject with when `signal` aborts.
 * @param signal An aborted signal.
 * @returns The signal's reason if it is an Error, else an `AbortError`.
 */
export function abortError(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  return reason instanceof Error
    ? reason
    : new DOMException("The upload was cancelled.", "AbortError");
}

/**
 * Whether a failed part upload is worth another try: no response at all,
 * 429, or any 5xx. Everything else, such as 409 `upload_not_active`, fails at
 * once.
 * @param error What the attempt threw.
 * @returns True when the part should be sent again.
 */
export function isRetryable(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  return (
    error.failure === "network" || error.status === 429 || error.status >= 500
  );
}

/**
 * The delay before retry number `retry`, with jitter.
 * @param retry 0 for the first retry, up to {@link MAX_RETRIES} - 1.
 * @param random A number in [0, 1), `Math.random` by default.
 * @returns The delay in milliseconds.
 */
export function backoffDelay(retry: number, random: () => number): number {
  const base =
    RETRY_DELAYS_MS[Math.min(retry, RETRY_DELAYS_MS.length - 1)] ?? 16000;
  return Math.round(base * (1 + JITTER_RATIO * random()));
}

/**
 * The wait before retry number `retry` after `error`: the server's
 * `Retry-After` on a 429 when it sent one, else {@link backoffDelay}.
 * @param error What the failed attempt threw.
 * @param retry 0 for the first retry, up to {@link MAX_RETRIES} - 1.
 * @param random A number in [0, 1), for the backoff jitter.
 * @returns The delay in milliseconds.
 */
export function retryDelay(
  error: unknown,
  retry: number,
  random: () => number,
): number {
  if (
    error instanceof ApiError &&
    error.status === 429 &&
    error.retryAfterMs !== undefined
  ) {
    return Math.min(error.retryAfterMs, MAX_RETRY_AFTER_MS);
  }
  return backoffDelay(retry, random);
}

/** What {@link withRetry} needs besides the attempt itself. */
export interface RetryOptions {
  /** Stops waiting and retrying. */
  signal: AbortSignal;
  /** Returns a number in [0, 1) for the jitter. */
  random?: () => number;
  /** Waits between attempts; {@link sleep} by default. */
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
}

/**
 * Runs `attempt` and retries it on {@link isRetryable} errors, up to
 * {@link MAX_RETRIES} times with exponential backoff, or after the server's
 * `Retry-After` on a 429 ({@link retryDelay}).
 * @param attempt One try; it receives the attempt number, starting at 0.
 * @param options Abort signal, jitter source and wait function.
 * @returns What the first successful attempt returned.
 * @throws The last error, or the first one that is not retryable.
 */
export async function withRetry<T>(
  attempt: (n: number) => Promise<T>,
  options: RetryOptions,
): Promise<T> {
  const { signal, random = Math.random, wait = sleep } = options;
  for (let n = 0; ; n++) {
    try {
      return await attempt(n);
    } catch (error) {
      if (signal.aborted) throw abortError(signal);
      if (n >= MAX_RETRIES || !isRetryable(error)) throw error;
      await wait(retryDelay(error, n, random), signal);
    }
  }
}
