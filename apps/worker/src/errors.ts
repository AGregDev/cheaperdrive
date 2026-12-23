/**
 * Error responses in the shared {@link ErrorBody} format.
 */
import { ErrorBody, type ErrorCode } from "@cheaperdrive/api";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

/** The HTTP status that goes with each error code. */
export const errorStatus: Record<ErrorCode, ContentfulStatusCode> = {
  unauthenticated: 401,
  forbidden: 403,
  account_disabled: 403,
  device_disconnected: 403,
  csrf_rejected: 403,
  not_found: 404,
  invalid_request: 400,
  invalid_name: 400,
  part_size_mismatch: 400,
  storage_test_failed: 400,
  name_conflict: 409,
  upload_not_active: 409,
  upload_incomplete: 409,
  storage_in_use: 409,
  length_required: 411,
  quota_exceeded: 413,
  file_too_large: 413,
  range_not_satisfiable: 416,
  internal: 500,
  access_not_configured: 503,
  master_key_not_configured: 503,
  storage_unavailable: 503,
};

const defaultMessages: Record<ErrorCode, string> = {
  unauthenticated: "Sign in with Cloudflare Access to use cheaperdrive.",
  forbidden: "This identity may not use this route.",
  account_disabled: "The owner has disabled this account.",
  device_disconnected: "This PC is not connected to cheaperdrive any more.",
  csrf_rejected: "Cross-origin request rejected.",
  not_found: "Not found.",
  invalid_request: "The request is not valid.",
  invalid_name: "This name is not allowed.",
  part_size_mismatch: "This part does not have the size it must have.",
  name_conflict: "Something in this folder already has this name.",
  upload_not_active: "This upload is finished, cancelled or expired.",
  upload_incomplete: "Some parts of this upload have not arrived yet.",
  storage_test_failed: "The connection test failed.",
  storage_in_use:
    "This is a bucket cheaperdrive already uses, under another address.",
  length_required: "Send Content-Length with each part.",
  quota_exceeded: "This file would go over your storage quota.",
  file_too_large: "This file is too large.",
  range_not_satisfiable: "The requested range is outside the file.",
  internal: "Something went wrong. Try again later.",
  access_not_configured:
    "Cloudflare Access is not configured: set ACCESS_TEAM_DOMAIN and ACCESS_AUD.",
  master_key_not_configured:
    "MASTER_KEY is not set, so storage keys cannot be saved safely.",
  storage_unavailable:
    "The storage bucket cannot be reached right now. Try again later.",
};

/** Builds a validated {@link ErrorBody} with the default message for `code`. */
export function errorBody(code: ErrorCode, message?: string): ErrorBody {
  return ErrorBody.parse({
    error: { code, message: message ?? defaultMessages[code] },
  });
}

/** A JSON error response with the status that belongs to `code`. */
export function errorResponse(
  c: Context,
  code: ErrorCode,
  message?: string,
): Response {
  return c.json(errorBody(code, message), errorStatus[code]);
}

/**
 * A failure that maps to one {@link ErrorCode}. Route handlers throw it; the
 * app's error handler turns it into the matching {@link ErrorBody} response.
 */
export class ApiError extends Error {
  /** The code sent in `error.code`. */
  readonly code: ErrorCode;

  /** `message` replaces the default message for `code`; it is sent to the client. */
  constructor(code: ErrorCode, message?: string) {
    super(message ?? defaultMessages[code]);
    this.name = "ApiError";
    this.code = code;
  }
}
