// The words the upload list shows. Server text is never shown for failures:
// each known code has its own sentence, everything else a generic one.

import { ApiError } from "../api/client";

/** `quota_exceeded`. */
export const QUOTA_EXCEEDED_MESSAGE =
  "Not enough space: this file would go over your storage quota.";

/** `file_too_large`, or a file above `MAX_FILE_SIZE` before sending. */
export const FILE_TOO_LARGE_MESSAGE = "This file is too large.";

/** No response from the server. */
export const NETWORK_MESSAGE = "The connection to cheaperdrive was lost.";

/** `upload_not_active`: the session was completed, cancelled or expired. */
export const UPLOAD_NOT_ACTIVE_MESSAGE = "This upload is no longer active.";

/** Anything else, including every 5xx. */
export const GENERIC_UPLOAD_MESSAGE = "Something went wrong.";

/**
 * The short reason shown after "Failed: " for an upload error.
 * @param error What the upload threw.
 * @returns A sentence for people; never the server's raw text.
 */
export function uploadErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return GENERIC_UPLOAD_MESSAGE;
  if (error.failure === "network") return NETWORK_MESSAGE;
  switch (error.code) {
    case "quota_exceeded":
      return QUOTA_EXCEEDED_MESSAGE;
    case "file_too_large":
      return FILE_TOO_LARGE_MESSAGE;
    case "upload_not_active":
      return UPLOAD_NOT_ACTIVE_MESSAGE;
    default:
      return GENERIC_UPLOAD_MESSAGE;
  }
}
