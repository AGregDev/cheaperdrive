/**
 * Shared test helpers: Access tokens signed with the in-memory test key, a
 * fetch wrapper with an execution context, and D1 cleanup.
 */
import {
  createExecutionContext,
  waitOnExecutionContext,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { FileEntry, UploadSession } from "@cheaperdrive/api";
import type { OpenAPIHono } from "@hono/zod-openapi";
import { importJWK, SignJWT, type JWTPayload } from "jose";
import { z } from "zod";
import type { AppEnv } from "../src/app";
import type { StorageAdapter } from "../src/storage";
import { R2_STORAGE_ID, type StorageProvider } from "../src/storages";

/** The fake Access team from vitest.config.ts. */
export const TEAM = env.ACCESS_TEAM_DOMAIN;
/** The fake AUD tag from vitest.config.ts. */
export const AUD = env.ACCESS_AUD;
/** A hostname that is not local, like a real deployment. */
export const PROD_ORIGIN = "https://cheaperdrive.example.workers.dev";

const PrivateJwk = z.object({
  kty: z.literal("RSA"),
  kid: z.string(),
  n: z.string(),
  e: z.string(),
  d: z.string(),
  p: z.string(),
  q: z.string(),
  dp: z.string(),
  dq: z.string(),
  qi: z.string(),
});

const testJwk = PrivateJwk.parse(env.TEST_ACCESS_PRIVATE_JWK);
const testKey = await importJWK(testJwk, "RS256");

/** Options for {@link signAccessToken}. */
export interface SignOptions {
  issuer?: string;
  audience?: string | string[];
  /** Seconds from now; negative for an expired token. */
  expiresIn?: number;
  /** Seconds from now for `nbf`. */
  notBefore?: number;
}

/** Signs an Access-style token with the test key that the fake JWKS serves. */
export async function signAccessToken(
  claims: JWTPayload,
  options: SignOptions = {},
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const jwt = new SignJWT({ type: "app", ...claims })
    .setProtectedHeader({ alg: "RS256", kid: testJwk.kid })
    .setIssuer(options.issuer ?? TEAM)
    .setAudience(options.audience ?? [AUD])
    .setIssuedAt(now)
    .setExpirationTime(now + (options.expiresIn ?? 3600));
  if (options.notBefore !== undefined) {
    jwt.setNotBefore(now + options.notBefore);
  }
  return jwt.sign(testKey);
}

/** A user token for `email`. */
export function userToken(email: string): Promise<string> {
  return signAccessToken({ email, sub: crypto.randomUUID() });
}

/** Request headers carrying an Access token. */
export function accessHeaders(token: string): Record<string, string> {
  return { "Cf-Access-Jwt-Assertion": token };
}

/** Environment changes for {@link callApp}. */
export interface EnvChanges {
  set?: Partial<Cloudflare.Env>;
  /** Variables to remove entirely. */
  omit?: (keyof Cloudflare.Env)[];
}

/** Calls `app` like the runtime would and waits for its `waitUntil` work. */
export async function callApp(
  app: OpenAPIHono<AppEnv>,
  url: string,
  init: RequestInit = {},
  changes: EnvChanges = {},
): Promise<Response> {
  const ctx = createExecutionContext();
  const testEnv: Cloudflare.Env = { ...env, ...changes.set };
  for (const key of changes.omit ?? []) {
    Reflect.deleteProperty(testEnv, key);
  }
  const response = await app.fetch(new Request(url, init), testEnv, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}

/**
 * Deletes every row the tests create, children before parents: activity,
 * share links, the deletion outbox, upload parts and sessions, files (their versions
 * cascade), folders and users. Storage is per test file; see
 * {@link clearBucket}.
 */
export async function resetUsers(): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM activity_events"),
    env.DB.prepare("DELETE FROM share_links"),
    env.DB.prepare("DELETE FROM object_deletions"),
    env.DB.prepare("DELETE FROM storage_copies"),
    env.DB.prepare("DELETE FROM job_leases"),
    env.DB.prepare("DELETE FROM storage_settings"),
    env.DB.prepare("DELETE FROM upload_parts"),
    env.DB.prepare("DELETE FROM upload_sessions"),
    env.DB.prepare("DELETE FROM versions"),
    env.DB.prepare("DELETE FROM files"),
    env.DB.prepare("DELETE FROM devices"),
    env.DB.prepare("DELETE FROM folders"),
    env.DB.prepare("DELETE FROM users"),
  ]);
}

/** A provider whose every storage is `adapter`. */
export function only(adapter: StorageAdapter): StorageProvider {
  return {
    active: () => Promise.resolve({ id: R2_STORAGE_ID, adapter }),
    byId: () => Promise.resolve(adapter),
  };
}

/** Deletes every object in the test bucket. */
export async function clearBucket(): Promise<void> {
  for (;;) {
    const page = await env.BUCKET.list();
    if (page.objects.length > 0) {
      await env.BUCKET.delete(page.objects.map((object) => object.key));
    }
    if (!page.truncated) {
      return;
    }
  }
}

/** A signed-in test user. */
export interface TestUser {
  email: string;
  token: string;
  id: string;
  homeId: string;
}

const MeShape = z.object({
  user: z.object({ id: z.string() }),
  homeFolder: z.object({ id: z.string() }),
});

/** Signs `email` in through `/api/me`, creating the user on first use. */
export async function signIn(
  app: OpenAPIHono<AppEnv>,
  email: string,
): Promise<TestUser> {
  const token = await userToken(email);
  const response = await callApp(app, `${PROD_ORIGIN}/api/me`, {
    headers: accessHeaders(token),
  });
  const me = MeShape.parse(await response.json());
  return { email, token, id: me.user.id, homeId: me.homeFolder.id };
}

/** A database where `first` happens right before the first batch is written. */
export function racing(
  first: () => Promise<unknown>,
): Pick<D1Database, "prepare" | "batch"> {
  let raced = false;
  return {
    prepare: (sql) => env.DB.prepare(sql),
    batch: async (statements) => {
      if (!raced) {
        raced = true;
        await first();
      }
      return env.DB.batch(statements);
    },
  };
}

/** Options for {@link api}. */
export interface ApiInit {
  /** Sent as a JSON body with its content type. */
  json?: unknown;
  /** A raw body; `json` wins when both are set. */
  body?: BodyInit | null;
  headers?: Record<string, string>;
  /** Leave out the `Origin` header that unsafe methods otherwise get. */
  noOrigin?: boolean;
}

/** Calls `app` as `user` on `path`, with `Origin` on unsafe methods. */
export async function api(
  app: OpenAPIHono<AppEnv>,
  user: TestUser,
  method: string,
  path: string,
  init: ApiInit = {},
): Promise<Response> {
  const headers: Record<string, string> = {
    ...accessHeaders(user.token),
    ...init.headers,
  };
  if (!["GET", "HEAD"].includes(method) && init.noOrigin !== true) {
    headers.Origin = PROD_ORIGIN;
  }
  let body = init.body ?? null;
  if (init.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(init.json);
  }
  return callApp(app, `${PROD_ORIGIN}${path}`, { method, headers, body });
}

/** Runs a query and parses every row with `schema`. */
export async function rows<T extends z.ZodType>(
  schema: T,
  sql: string,
  ...params: unknown[]
): Promise<z.infer<T>[]> {
  const { results } = await env.DB.prepare(sql)
    .bind(...params)
    .all();
  return z.array(schema).parse(results);
}

/** Uploads a small file to a folder (the home folder by default) through the API. */
export async function uploadText(
  app: OpenAPIHono<AppEnv>,
  user: TestUser,
  name: string,
  bytes: Uint8Array,
  mimeType = "text/html",
  folderId = user.homeId,
): Promise<FileEntry> {
  const start = await api(app, user, "POST", "/api/uploads", {
    json: { folderId, name, size: bytes.length, mimeType },
  });
  const session = UploadSession.parse(await start.json());
  if (bytes.length > 0) {
    const part = await api(
      app,
      user,
      "PUT",
      `/api/uploads/${session.id}/parts/1`,
      {
        body: bytes,
        headers: { "Content-Length": String(bytes.length) },
      },
    );
    if (part.status !== 200) throw new Error("upload failed");
  }
  const done = await api(
    app,
    user,
    "POST",
    `/api/uploads/${session.id}/complete`,
    {
      json: { blake3: "cd".repeat(32) },
    },
  );
  if (done.status !== 201) throw new Error("upload failed");
  return FileEntry.parse(await done.json());
}
