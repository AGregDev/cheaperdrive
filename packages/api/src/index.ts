/**
 * The HTTP API contract shared by the Worker and the web app.
 *
 * The Worker validates its responses against these schemas and builds the
 * OpenAPI document from them; the web app parses every response with them.
 * Plain zod only: the Worker attaches OpenAPI names where it registers routes.
 */
import { z } from "zod";

/** Machine-readable error codes, sent in `error.code`. */
export const ErrorCode = z.enum([
  /** 401: no Access token, or one that fails validation. */
  "unauthenticated",
  /** 403: a valid identity that may not use this route, for example a service token on a user route. */
  "forbidden",
  /** 403: the owner disabled this account. */
  "account_disabled",
  /** 403: a state-changing request from another origin. */
  "csrf_rejected",
  /** 404: no such route or item. */
  "not_found",
  /** 503: ACCESS_TEAM_DOMAIN or ACCESS_AUD is missing, so the Worker refuses every API request. */
  "access_not_configured",
  /** 500: an unexpected failure; details are logged, never sent. */
  "internal",
]);
/** One of {@link ErrorCode}'s values. */
export type ErrorCode = z.infer<typeof ErrorCode>;

/** The body of every error response. `message` is for people, `code` for code. */
export const ErrorBody = z.object({
  error: z.object({
    code: ErrorCode,
    message: z.string().min(1),
  }),
});
/** A parsed {@link ErrorBody}. */
export type ErrorBody = z.infer<typeof ErrorBody>;

/** A family role (ADR 0007, ADR 0016). */
export const UserRole = z.enum(["owner", "member"]);
/** One of {@link UserRole}'s values. */
export type UserRole = z.infer<typeof UserRole>;

/** `GET /api/me`: the signed-in user and their home folder. */
export const Me = z.object({
  user: z.object({
    /** UUIDv7. */
    id: z.uuid(),
    /** Lower-case email from the Access token. */
    email: z.email(),
    displayName: z.string().min(1),
    role: UserRole,
  }),
  homeFolder: z.object({
    /** UUIDv7. */
    id: z.uuid(),
    name: z.string().min(1),
  }),
});
/** A parsed {@link Me} response. */
export type Me = z.infer<typeof Me>;
