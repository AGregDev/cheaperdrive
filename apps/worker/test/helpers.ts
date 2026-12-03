/**
 * Shared test helpers: Access tokens signed with the in-memory test key, a
 * fetch wrapper with an execution context, and D1 cleanup.
 */
import {
  createExecutionContext,
  waitOnExecutionContext,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import type { OpenAPIHono } from "@hono/zod-openapi";
import { importJWK, SignJWT, type JWTPayload } from "jose";
import { z } from "zod";
import type { AppEnv } from "../src/app";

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

/** Deletes every user, folder and activity event (storage is per test file). */
export async function resetUsers(): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM activity_events"),
    env.DB.prepare("DELETE FROM folders"),
    env.DB.prepare("DELETE FROM users"),
  ]);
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
