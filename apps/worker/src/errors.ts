/**
 * Error responses in the shared {@link ErrorBody} format.
 */
import { ErrorBody, type ErrorCode } from "@cheaperdrive/api";
import type { Context } from "hono";

/** The HTTP status that goes with each error code. */
export const errorStatus: Record<ErrorCode, 401 | 403 | 404 | 500 | 503> = {
  unauthenticated: 401,
  forbidden: 403,
  account_disabled: 403,
  csrf_rejected: 403,
  not_found: 404,
  internal: 500,
  access_not_configured: 503,
};

const defaultMessages: Record<ErrorCode, string> = {
  unauthenticated: "Sign in with Cloudflare Access to use cheaperdrive.",
  forbidden: "This identity may not use this route.",
  account_disabled: "The owner has disabled this account.",
  csrf_rejected: "Cross-origin request rejected.",
  not_found: "Not found.",
  internal: "Something went wrong. Try again later.",
  access_not_configured:
    "Cloudflare Access is not configured: set ACCESS_TEAM_DOMAIN and ACCESS_AUD.",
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
