/**
 * The Hono app: middleware order, routes and error handling.
 *
 * Request flow for `/api/*` (except `GET /api/health`, which is public):
 * 0. Headers: every response gets `Cache-Control: no-store` and `nosniff`.
 * 1. CSRF: unsafe methods need an `Origin` equal to the request's own origin.
 * 2. Identity: the dev identity on localhost, else Access settings (503),
 *    the Access JWT (401) and its claims (403 for service tokens).
 * 3. User: find or create the user and home folder; 403 if disabled.
 *
 * `/s/*` never runs this middleware and never mounts the API (ADR 0017).
 */
import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import type { MiddlewareHandler } from "hono";
import {
  ACCESS_JWT_HEADER,
  createAccessVerifier,
  getAccessJwks,
  type JwksFactory,
} from "./access";
import { errorResponse } from "./errors";
import { ErrorBodySchema, HealthSchema, MeSchema } from "./schemas";
import { devAccessEmail, parseAccessSettings } from "./settings";
import { createUser, findUser, touchLastSeen, type CurrentUser } from "./users";

/** Hono environment of the app: Worker bindings and per-request variables. */
export interface AppEnv {
  Bindings: Env;
  Variables: {
    /** The signed-in user, set by the identity middleware. */
    user: CurrentUser;
  };
}

/** Options for {@link createApp}; tests inject a key set here. */
export interface AppOptions {
  /** Key getter per team domain. Default: the cached remote Access JWKS. */
  jwks?: JwksFactory;
}

/** Name of the OpenAPI security scheme for the Access token. */
export const ACCESS_SECURITY_SCHEME = "cloudflareAccess";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

let devIdentityWarned = false;
let settingsWarned = false;

function errorContent(description: string) {
  return {
    description,
    content: { "application/json": { schema: ErrorBodySchema } },
  };
}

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
  security: [{ [ACCESS_SECURITY_SCHEME]: [] }],
  responses: {
    200: {
      description: "The signed-in user and their home folder.",
      content: { "application/json": { schema: MeSchema } },
    },
    401: errorContent(
      "`unauthenticated`: no Access token, or one that fails validation.",
    ),
    403: errorContent(
      "`forbidden`: a service token; `account_disabled`: the owner disabled this account.",
    ),
    500: errorContent("`internal`: an unexpected failure."),
    503: errorContent(
      "`access_not_configured`: ACCESS_TEAM_DOMAIN or ACCESS_AUD is missing or invalid.",
    ),
  },
});

/**
 * Every `/api/*` response, errors included, must never be cached (it is
 * per-user) or sniffed as another content type.
 */
const apiHeaders: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next();
  c.res.headers.set("Cache-Control", "no-store");
  c.res.headers.set("X-Content-Type-Options", "nosniff");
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
    const touch = touchLastSeen(db, user);
    if (touch !== undefined) {
      c.executionCtx.waitUntil(
        touch.catch((error: unknown) => {
          console.error(
            `users: last_seen_at update failed: ${error instanceof Error ? error.message : "unknown"}`,
          );
        }),
      );
    }
    c.set("user", user);
    return next();
  };
}

/** Builds the app. Production uses the defaults; tests pass a JWKS factory. */
export function createApp(options: AppOptions = {}): OpenAPIHono<AppEnv> {
  const app = new OpenAPIHono<AppEnv>();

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

  // Unknown /api/* paths, and every /s/* path until share links exist.
  app.notFound((c) => errorResponse(c, "not_found"));

  app.onError((error, c) => {
    console.error(`unhandled error: ${error.name}: ${error.message}`);
    return errorResponse(c, "internal");
  });

  return app;
}
