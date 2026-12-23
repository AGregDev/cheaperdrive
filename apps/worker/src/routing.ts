/**
 * Pieces shared by every route module: the Hono environment, the OpenAPI
 * security scheme and the documented error responses.
 */
import type { S3Config } from "./s3";
import type { StorageAdapter } from "./storage";
import type { StorageProvider } from "./storages";
import { ErrorBodySchema } from "./schemas";
import type { CurrentUser } from "./users";

/** Hono environment of the app: Worker bindings and per-request variables. */
export interface AppEnv {
  Bindings: Env;
  Variables: {
    /** The signed-in user, set by the identity middleware. */
    user: CurrentUser;
  };
}

/** Name of the OpenAPI security scheme for the Access token. */
export const ACCESS_SECURITY_SCHEME = "cloudflareAccess";

/** The `security` of every route that needs a signed-in user. */
export const userSecurity = [{ [ACCESS_SECURITY_SCHEME]: [] }];

/** Opens an S3-compatible bucket; tests replace it. */
export type OpenS3 = (config: S3Config) => StorageAdapter;

/** What route modules need from the app's options. */
export interface RouteOptions {
  /** Most entries in one folder listing page. */
  listingPageSize: number;
  /** The storages of a request's environment. */
  storage: (env: Env) => StorageProvider;
  /** Opens the bucket the owner is testing or saving. */
  openS3: OpenS3;
}

/** A documented JSON error response. */
export function errorContent(description: string) {
  return {
    description,
    content: { "application/json": { schema: ErrorBodySchema } },
  };
}

/**
 * The error responses every signed-in route can give, besides its own. Set
 * `unsafe` for methods that run the CSRF check.
 */
export function commonErrors(unsafe: boolean) {
  return {
    401: errorContent(
      "`unauthenticated`: no Access token, or one that fails validation.",
    ),
    403: errorContent(
      unsafe
        ? "`csrf_rejected`: `Origin` is missing or another origin; `forbidden`: a service token; `account_disabled`: the owner disabled this account; `device_disconnected`: the key of a PC that is not connected."
        : "`forbidden`: a service token; `account_disabled`: the owner disabled this account; `device_disconnected`: the key of a PC that is not connected.",
    ),
    500: errorContent("`internal`: an unexpected failure."),
    503: errorContent(
      "`access_not_configured`: ACCESS_TEAM_DOMAIN or ACCESS_AUD is missing or invalid.",
    ),
  };
}
