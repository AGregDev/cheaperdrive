/**
 * The Hono app: middleware order, routes and error handling.
 *
 * Request flow for `/api/*` (except `GET /api/health`, which is public):
 * 0. Headers: every response gets `nosniff`, and `Cache-Control: no-store`
 *    unless the route set its own (raw downloads do).
 * 1. CSRF: unsafe methods need an `Origin` equal to the request's own origin.
 * 2. Identity: the dev identity on localhost, else Access settings (503),
 *    the Access JWT (401) and its claims (403 for service tokens).
 * 3. User: find or create the user and home folder; 403 if disabled.
 * 4. PC: a request with a PC's key gets 403 once that PC is disconnected.
 *
 * `/s/*` never runs this middleware and never mounts the API (ADR 0017).
 */
// @hono/zod-openapi first: it adds `.openapi()` to zod before any schema
// module runs.
import { createRoute, OpenAPIHono, type Hook } from "@hono/zod-openapi";
import { DEVICE_KEY_HEADER, LISTING_PAGE_SIZE } from "@cheaperdrive/api";
import type { MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import {
  ACCESS_JWT_HEADER,
  createAccessVerifier,
  getAccessJwks,
  type JwksFactory,
} from "./access";
import { checkDevice, registerDeviceRoutes } from "./devices";
import { ApiError, errorResponse } from "./errors";
import { registerFileRoutes } from "./files";
import { registerFolderRoutes } from "./folders";
import { registerItemRoutes } from "./items";
import {
  ACCESS_SECURITY_SCHEME,
  commonErrors,
  userSecurity,
  type AppEnv,
  type OpenS3,
} from "./routing";
import { HealthSchema, MeSchema } from "./schemas";
import { devAccessEmail, parseAccessSettings } from "./settings";
import { S3Error, s3Storage } from "./s3";
import { registerShareRoutes } from "./shares";
import { createVisitorApp } from "./visitor";
import { registerStorageRoutes } from "./storageRoutes";
import {
  storagesFor,
  StorageUnavailableError,
  type StorageProvider,
} from "./storages";
import { registerTrashRoutes } from "./trash";
import { registerUploadRoutes } from "./uploads";
import { createUser, findUser, touchLastSeen } from "./users";

export { ACCESS_SECURITY_SCHEME, type AppEnv } from "./routing";

/** Options for {@link createApp}; tests inject dependencies here. */
export interface AppOptions {
  /** Key getter per team domain. Default: the cached remote Access JWKS. */
  jwks?: JwksFactory;
  /** Most entries per folder listing page. Default: `LISTING_PAGE_SIZE`. */
  listingPageSize?: number;
  /** The storages of an environment. Default: {@link storagesFor}. */
  storage?: (env: Env) => StorageProvider;
  /** Opens a bucket from the storage settings form. Default: {@link s3Storage}. */
  openS3?: OpenS3;
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

let devIdentityWarned = false;
let settingsWarned = false;

const healthRoute = createRoute({
  method: "get",
  path: "/api/health",
  summary: "Health check",
  description: "Public. Answers without Cloudflare Access or D1.",
  responses: {
    200: {
      description: "The Worker is up.",
      content: { "application/json": { schema: HealthSchema } },
    },
  },
});

const meRoute = createRoute({
  method: "get",
  path: "/api/me",
  summary: "The signed-in user",
  description:
    "Returns the user and their home folder. The first request of a new email creates both; the first user ever becomes the owner.",
  security: userSecurity,
  responses: {
    200: {
      description: "The signed-in user and their home folder.",
      content: { "application/json": { schema: MeSchema } },
    },
    ...commonErrors(false),
  },
});

/**
 * Every `/api/*` response, errors included, must never be sniffed as another
 * content type, and is `no-store` (it is per-user) unless the route chose
 * its own `Cache-Control`, as raw downloads do (`private, no-cache`).
 */
const apiHeaders: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next();
  if (!c.res.headers.has("Cache-Control")) {
    c.res.headers.set("Cache-Control", "no-store");
  }
  c.res.headers.set("X-Content-Type-Options", "nosniff");
};

/**
 * Failed zod checks answer with the shared error body: `invalid_name` with
 * the rule's message when the field is `name`, else `invalid_request`.
 */
export const validationHook: Hook<
  unknown,
  AppEnv,
  string,
  Response | undefined
> = (result, c) => {
  if (result.success) {
    return undefined;
  }
  const nameIssue = result.error.issues.find(
    (issue) => issue.path.length === 1 && issue.path[0] === "name",
  );
  if (nameIssue !== undefined) {
    return errorResponse(c, "invalid_name", nameIssue.message);
  }
  const fields = [
    ...new Set(result.error.issues.map((issue) => issue.path.join("."))),
  ].filter((field) => field !== "");
  return errorResponse(
    c,
    "invalid_request",
    fields.length === 0
      ? undefined
      : `The request is not valid: check ${fields.join(", ")}.`,
  );
};

/** Rejects unsafe methods unless `Origin` is the request's own origin. */
const csrfGuard: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (SAFE_METHODS.has(c.req.method)) {
    return next();
  }
  const origin = c.req.header("Origin");
  if (origin === undefined || origin !== new URL(c.req.url).origin) {
    console.warn("csrf: rejected an unsafe request from another origin");
    return errorResponse(c, "csrf_rejected");
  }
  return next();
};

function isPublic(method: string, path: string): boolean {
  return (method === "GET" || method === "HEAD") && path === "/api/health";
}

function identityMiddleware(jwks: JwksFactory): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (isPublic(c.req.method, c.req.path)) {
      return next();
    }

    let email = devAccessEmail(c.env, c.req.url);
    if (email !== undefined) {
      if (!devIdentityWarned) {
        devIdentityWarned = true;
        console.warn(
          "access: DEV_ACCESS_EMAIL dev identity is active for localhost requests",
        );
      }
    } else {
      const settings = parseAccessSettings(c.env);
      if (!settings.ok) {
        if (!settingsWarned) {
          settingsWarned = true;
          console.error(
            `access: not configured, invalid or missing: ${settings.invalid.join(", ")}`,
          );
        }
        return errorResponse(c, "access_not_configured");
      }
      const token = c.req.header(ACCESS_JWT_HEADER);
      if (token === undefined || token === "") {
        console.warn("access: rejected (no_token)");
        return errorResponse(c, "unauthenticated");
      }
      const verify = createAccessVerifier(
        settings.settings,
        jwks(settings.settings.teamDomain),
      );
      const result = await verify(token);
      if (!result.ok) {
        console.warn(`access: rejected (${result.reason})`);
        return errorResponse(c, "unauthenticated");
      }
      if (result.identity.kind === "service") {
        console.warn("access: service token on a user route");
        return errorResponse(
          c,
          "forbidden",
          "Service tokens cannot use this route.",
        );
      }
      email = result.identity.email;
    }

    const db = c.env.DB;
    const user = (await findUser(db, email)) ?? (await createUser(db, email));
    if (user.disabledAt !== null) {
      return errorResponse(c, "account_disabled");
    }
    const deviceKey = c.req.header(DEVICE_KEY_HEADER);
    // Before anything else starts: it throws for a disconnected PC.
    const device =
      deviceKey === undefined
        ? undefined
        : await checkDevice(db, user, deviceKey);
    const touches = { users: touchLastSeen(db, user), devices: device?.seen };
    for (const [table, touch] of Object.entries(touches)) {
      if (touch !== undefined) {
        c.executionCtx.waitUntil(
          touch.catch((error: unknown) => {
            console.error(
              `${table}: last_seen_at update failed: ${error instanceof Error ? error.message : "unknown"}`,
            );
          }),
        );
      }
    }
    c.set("user", user);
    return next();
  };
}

/** Builds the app. Production uses the defaults; tests pass a JWKS factory. */
export function createApp(options: AppOptions = {}): OpenAPIHono<AppEnv> {
  const app = new OpenAPIHono<AppEnv>({ defaultHook: validationHook });
  const routeOptions = {
    listingPageSize: options.listingPageSize ?? LISTING_PAGE_SIZE,
    storage: options.storage ?? storagesFor,
    openS3: options.openS3 ?? s3Storage,
  };

  app.openAPIRegistry.registerComponent(
    "securitySchemes",
    ACCESS_SECURITY_SCHEME,
    {
      type: "apiKey",
      in: "header",
      name: ACCESS_JWT_HEADER,
      description:
        "The Cloudflare Access application token. Access adds it; clients never set it themselves.",
    },
  );

  app.use("/api/*", apiHeaders);
  app.use("/api/*", csrfGuard);
  app.use("/api/*", identityMiddleware(options.jwks ?? getAccessJwks));

  app.openapi(healthRoute, (c) =>
    c.json(HealthSchema.parse({ status: "ok" }), 200),
  );

  app.openapi(meRoute, (c) => {
    const user = c.get("user");
    const body = MeSchema.parse({
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        role: user.role,
      },
      homeFolder: user.homeFolder,
    });
    return c.json(body, 200);
  });

  registerFolderRoutes(app, routeOptions);
  registerUploadRoutes(app, routeOptions);
  registerFileRoutes(app, routeOptions);
  registerItemRoutes(app);
  registerTrashRoutes(app);
  registerStorageRoutes(app, routeOptions);

  registerShareRoutes(app);
  registerDeviceRoutes(app);
  // Not under /api: none of the middleware above runs for these.
  app.route("/s", createVisitorApp(routeOptions));

  // Unknown /api/* paths, and /s/* paths that cannot be a share link.
  app.notFound((c) => errorResponse(c, "not_found"));

  app.onError((error, c) => {
    if (error instanceof ApiError) {
      return errorResponse(c, error.code, error.message);
    }
    // Hono's own request checks: malformed JSON, an unsupported media type.
    if (error instanceof HTTPException && error.status < 500) {
      return errorResponse(c, "invalid_request");
    }
    if (error instanceof S3Error || error instanceof StorageUnavailableError) {
      // Both messages are built without keys, names or service text.
      console.error(error.message);
      return errorResponse(c, "storage_unavailable");
    }
    console.error(`unhandled error: ${error.name}: ${error.message}`);
    return errorResponse(c, "internal");
  });

  return app;
}
