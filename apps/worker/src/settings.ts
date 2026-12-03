/**
 * Worker settings read from the environment (ADR 0003). Every value is
 * parsed with zod; anything missing or invalid makes the API fail closed.
 */
import { z } from "zod";

/** The team domain shipped in `.dev.vars.example`; never a real setting. */
export const PLACEHOLDER_TEAM_DOMAIN = "https://your-team.cloudflareaccess.com";
/** The AUD placeholder shipped in `.dev.vars.example`; never a real setting. */
export const PLACEHOLDER_AUD = "replace-with-your-access-aud-tag";

/**
 * `ACCESS_TEAM_DOMAIN`: `https://<team>.cloudflareaccess.com`, lower-cased,
 * with any trailing slash removed. This exact string is the expected `iss`.
 */
export const TeamDomain = z
  .string()
  .trim()
  .toLowerCase()
  .transform((value) => value.replace(/\/+$/u, ""))
  .pipe(
    z
      .string()
      .regex(
        /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/u,
        "must be https://<team>.cloudflareaccess.com",
      )
      .refine((value) => value !== PLACEHOLDER_TEAM_DOMAIN, {
        error: "is still the placeholder from .dev.vars.example",
      }),
  );

/** `ACCESS_AUD`: the Access application's AUD tag, 64 lower-case hex characters. */
export const AudTag = z
  .string()
  .trim()
  .refine((value) => value !== PLACEHOLDER_AUD, {
    error: "is still the placeholder from .dev.vars.example",
  })
  .pipe(
    z.string().regex(/^[0-9a-f]{64}$/u, "must be 64 lower-case hex characters"),
  );

const AccessSettingsEnv = z
  .object({ ACCESS_TEAM_DOMAIN: TeamDomain, ACCESS_AUD: AudTag })
  .transform((env) => ({
    teamDomain: env.ACCESS_TEAM_DOMAIN,
    aud: env.ACCESS_AUD,
  }));

/** Parsed Cloudflare Access settings. */
export type AccessSettings = z.output<typeof AccessSettingsEnv>;

/** The result of {@link parseAccessSettings}. Failures name the variables, never their values. */
export type AccessSettingsResult =
  { ok: true; settings: AccessSettings } | { ok: false; invalid: string[] };

/** Reads `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` from the Worker environment. */
export function parseAccessSettings(env: unknown): AccessSettingsResult {
  const parsed = AccessSettingsEnv.safeParse(env);
  if (parsed.success) {
    return { ok: true, settings: parsed.data };
  }
  const invalid = [
    ...new Set(
      parsed.error.issues.map((issue) => String(issue.path[0] ?? "env")),
    ),
  ];
  return { ok: false, invalid };
}

const DevEnv = z.object({
  // Validate before lower-casing, like the Access email claim (access.ts).
  DEV_ACCESS_EMAIL: z
    .string()
    .trim()
    .pipe(z.email())
    .transform((value) => value.toLowerCase()),
});

/** Hostnames where the dev identity may apply. */
const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The dev identity: `DEV_ACCESS_EMAIL` (lower-cased) when it is a valid email
 * and the request's hostname is exactly `localhost`, `127.0.0.1` or `[::1]`.
 * Anywhere else, or with an invalid value, it returns `undefined`.
 */
export function devAccessEmail(
  env: unknown,
  requestUrl: string,
): string | undefined {
  if (!LOCAL_HOSTNAMES.has(new URL(requestUrl).hostname)) {
    return undefined;
  }
  const parsed = DevEnv.safeParse(env);
  return parsed.success ? parsed.data.DEV_ACCESS_EMAIL : undefined;
}
