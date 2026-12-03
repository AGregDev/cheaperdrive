// Sends one upload part with XMLHttpRequest: unlike fetch, it reports upload
// progress (`upload.onprogress`), so the progress bar moves smoothly.

import { UploadedPart } from "@cheaperdrive/api";
import { ApiError, errorFromBody, partUrl } from "../api/client";
import { abortError, parseRetryAfter } from "./retry";

/** The parts of `XMLHttpRequest` that {@link sendPartWith} uses. */
export interface XhrLike {
  open(method: string, url: string): void;
  setRequestHeader(name: string, value: string): void;
  send(body: Blob): void;
  abort(): void;
  getResponseHeader(name: string): string | null;
  readonly status: number;
  readonly responseText: string;
  readonly upload: {
    addEventListener(
      type: "progress",
      listener: (event: { loaded: number }) => void,
    ): void;
  };
  addEventListener(
    type: "load" | "error" | "abort" | "timeout",
    listener: () => void,
  ): void;
}

/** Options for one part upload. */
export interface SendPartOptions {
  /** Called with the bytes of this part sent so far. */
  onProgress?: (loaded: number) => void;
  /** Aborts the request. */
  signal: AbortSignal;
}

/** Sends one part and resolves with what the server stored. */
export type SendPart = (
  uploadId: string,
  partNumber: number,
  body: Blob,
  options: SendPartOptions,
) => Promise<UploadedPart>;

/** No upload progress for this long aborts a part, which is then retried: 60 s. */
export const PART_STALL_TIMEOUT_MS = 60_000;

/** Options of {@link sendPartWith}. */
export interface SendPartWithOptions {
  /**
   * Abort a part when no upload progress arrives for this long, in
   * milliseconds. {@link PART_STALL_TIMEOUT_MS} by default.
   */
  stallTimeoutMs?: number;
  /** The current time in milliseconds, for `Retry-After` dates. */
  now?: () => number;
}

/**
 * Parses a response text as JSON.
 * @param text The response text.
 * @returns The JSON value, or undefined when it is not JSON.
 */
function parseJson(text: string): unknown {
  try {
    const value: unknown = JSON.parse(text);
    return value;
  } catch {
    return undefined;
  }
}

/**
 * Builds a {@link SendPart} on top of an XHR factory.
 *
 * A watchdog aborts a part when no upload progress event arrives for
 * `stallTimeoutMs` (counted from the send, then from each progress event,
 * until the response arrives) and rejects with a network {@link ApiError},
 * so the normal retry runs. There is no overall timeout: a large part on a
 * slow link may take many minutes while it keeps moving.
 * @param createXhr Makes a new request object; `new XMLHttpRequest()` in the app.
 * @param options The stall timeout and the clock.
 * @returns The part sender.
 */
export function sendPartWith(
  createXhr: () => XhrLike,
  options: SendPartWithOptions = {},
): SendPart {
  const { stallTimeoutMs = PART_STALL_TIMEOUT_MS, now = Date.now } = options;
  return (uploadId, partNumber, body, { onProgress, signal }) =>
    new Promise<UploadedPart>((resolve, reject) => {
      if (signal.aborted) {
        reject(abortError(signal));
        return;
      }
      const xhr = createXhr();
      let settled = false;
      let stallTimer: ReturnType<typeof setTimeout> | undefined;
      const onAbort = (): void => {
        xhr.abort();
      };
      const finish = (settle: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimeout(stallTimer);
        signal.removeEventListener("abort", onAbort);
        settle();
      };
      const networkError = (): void => {
        finish(() => {
          reject(new ApiError(0, { failure: "network" }));
        });
      };
      const watch = (): void => {
        clearTimeout(stallTimer);
        stallTimer = setTimeout(() => {
          // Settle first, so the abort event that follows is ignored.
          networkError();
          xhr.abort();
        }, stallTimeoutMs);
      };

      xhr.open("PUT", partUrl(uploadId, partNumber));
      xhr.setRequestHeader("Accept", "application/json");
      xhr.setRequestHeader("Content-Type", "application/octet-stream");
      xhr.upload.addEventListener("progress", (event) => {
        if (settled) return;
        watch();
        onProgress?.(event.loaded);
      });
      xhr.addEventListener("load", () => {
        finish(() => {
          const json = parseJson(xhr.responseText);
          if (xhr.status < 200 || xhr.status > 299) {
            reject(
              errorFromBody(xhr.status, json, {
                retryAfterMs: parseRetryAfter(
                  xhr.getResponseHeader("Retry-After"),
                  now(),
                ),
              }),
            );
            return;
          }
          const part = UploadedPart.safeParse(json);
          if (part.success) {
            resolve(part.data);
          } else {
            reject(new ApiError(xhr.status, { failure: "invalid-response" }));
          }
        });
      });
      xhr.addEventListener("error", networkError);
      xhr.addEventListener("timeout", networkError);
      xhr.addEventListener("abort", () => {
        finish(() => {
          reject(abortError(signal));
        });
      });
      signal.addEventListener("abort", onAbort, { once: true });
      xhr.send(body);
      watch();
    });
}

/** The app's part sender, using the browser's `XMLHttpRequest`. */
export const sendPart: SendPart = sendPartWith(() => new XMLHttpRequest());
