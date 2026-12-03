// Sends one upload part with XMLHttpRequest: unlike fetch, it reports upload
// progress (`upload.onprogress`), so the progress bar moves smoothly.

import { UploadedPart } from "@cheaperdrive/api";
import { ApiError, errorFromBody, partUrl } from "../api/client";
import { abortError } from "./retry";

/** The parts of `XMLHttpRequest` that {@link sendPartWith} uses. */
export interface XhrLike {
  open(method: string, url: string): void;
  setRequestHeader(name: string, value: string): void;
  send(body: Blob): void;
  abort(): void;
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
 * @param createXhr Makes a new request object; `new XMLHttpRequest()` in the app.
 * @returns The part sender.
 */
export function sendPartWith(createXhr: () => XhrLike): SendPart {
  return (uploadId, partNumber, body, { onProgress, signal }) =>
    new Promise<UploadedPart>((resolve, reject) => {
      if (signal.aborted) {
        reject(abortError(signal));
        return;
      }
      const xhr = createXhr();
      const onAbort = (): void => {
        xhr.abort();
      };
      const finish = (settle: () => void): void => {
        signal.removeEventListener("abort", onAbort);
        settle();
      };

      xhr.open("PUT", partUrl(uploadId, partNumber));
      xhr.setRequestHeader("Accept", "application/json");
      xhr.setRequestHeader("Content-Type", "application/octet-stream");
      xhr.upload.addEventListener("progress", (event) => {
        onProgress?.(event.loaded);
      });
      xhr.addEventListener("load", () => {
        finish(() => {
          const json = parseJson(xhr.responseText);
          if (xhr.status < 200 || xhr.status > 299) {
            reject(errorFromBody(xhr.status, json));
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
      const networkError = (): void => {
        finish(() => {
          reject(new ApiError(0, { failure: "network" }));
        });
      };
      xhr.addEventListener("error", networkError);
      xhr.addEventListener("timeout", networkError);
      xhr.addEventListener("abort", () => {
        finish(() => {
          reject(abortError(signal));
        });
      });
      signal.addEventListener("abort", onAbort, { once: true });
      xhr.send(body);
    });
}

/** The app's part sender, using the browser's `XMLHttpRequest`. */
export const sendPart: SendPart = sendPartWith(() => new XMLHttpRequest());
