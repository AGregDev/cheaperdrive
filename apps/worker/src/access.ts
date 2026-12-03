/**
 * Cloudflare Access JWT verification (ADR 0003).
 *
 * The token comes only from the `Cf-Access-Jwt-Assertion` header. It must be
 * RS256-signed by a key in the team JWKS, carry the application's AUD tag,
 * be issued by the team domain, and be inside its `nbf`/`exp` window (with a
 * small clock tolerance). Errors are reduced to short reason codes; the token
 * itself is never logged.
 */
import {
  createRemoteJWKSet,
  customFetch,
  errors,
  jwtVerify,
  type FetchImplementation,
  type JWTVerifyGetKey,
  type RemoteJWKSetOptions,
} from "jose";
import { z } from "zod";
import type { AccessSettings } from "./settings";

/** The request header Cloudflare Access puts the application token in. */
export const ACCESS_JWT_HEADER = "Cf-Access-Jwt-Assertion";

/** After a JWKS fetch, an unknown `kid` triggers no new fetch for this long. */
export const JWKS_COOLDOWN_MS = 60_000;
/** A cached JWKS is refetched once it is older than this. */
export const JWKS_MAX_AGE_MS = 10 * 60_000;
/** Abort a JWKS fetch after this long. */
export const JWKS_TIMEOUT_MS = 5_000;
/** Accepted clock skew for `exp` and `nbf`, in seconds. */
export const CLOCK_TOLERANCE_S = 30;

/** Builds a key getter for `getKey` from a team domain (`https://<team>.cloudflareaccess.com`). */
export type JwksFactory = (teamDomain: string) => JWTVerifyGetKey;

/** Options for {@link createAccessJwks}. */
export interface AccessJwksOptions {
  /** Replaces `fetch` for the JWKS request (tests count requests with it). */
  fetch?: FetchImplementation;
}

/**
 * A remote JWKS for the team's `/cdn-cgi/access/certs`, with the cooldown,
 * cache age and timeout above. Not cached; see {@link getAccessJwks}.
 */
export function createAccessJwks(
  teamDomain: string,
  options: AccessJwksOptions = {},
): JWTVerifyGetKey {
  const jwksOptions: RemoteJWKSetOptions = {
    cooldownDuration: JWKS_COOLDOWN_MS,
    cacheMaxAge: JWKS_MAX_AGE_MS,
    timeoutDuration: JWKS_TIMEOUT_MS,
  };
  if (options.fetch !== undefined) {
    jwksOptions[customFetch] = options.fetch;
  }
  return createRemoteJWKSet(
    new URL(`${teamDomain}/cdn-cgi/access/certs`),
    jwksOptions,
  );
}

const jwksByTeam = new Map<string, JWTVerifyGetKey>();

/**
 * The production {@link JwksFactory}: one remote JWKS per team domain, kept
 * at module scope so it survives across requests in the same isolate.
 */
export const getAccessJwks: JwksFactory = (teamDomain) => {
  let jwks = jwksByTeam.get(teamDomain);
  if (jwks === undefined) {
    jwks = createAccessJwks(teamDomain);
    jwksByTeam.set(teamDomain, jwks);
  }
  return jwks;
};

/** Who a valid Access token belongs to. */
export type AccessIdentity =
  { kind: "user"; email: string } | { kind: "service"; commonName: string };

/** The result of verifying a token. `reason` is a short code, safe to log. */
export type AccessVerification =
  { ok: true; identity: AccessIdentity } | { ok: false; reason: string };

/** Verifies one Access token string. */
export type AccessVerifier = (token: string) => Promise<AccessVerification>;

const Claims = z.object({
  email: z.string().optional(),
  common_name: z.string().optional(),
});

/**
 * An email claim: trimmed, checked with the ASCII-only `z.email()`, and only
 * then lower-cased. Lower-casing first would fold look-alikes such as the
 * Kelvin sign (U+212A) into ASCII and merge two identities.
 */
const Email = z
  .string()
  .trim()
  .pipe(z.email())
  .transform((value) => value.toLowerCase());

function rejectionReason(error: unknown): string {
  if (error instanceof errors.JWTClaimValidationFailed) {
    return `${error.code}:${error.claim}`;
  }
  if (error instanceof errors.JOSEError) {
    return error.code;
  }
  return "verify_failed";
}

/**
 * Maps verified claims to an identity: an `email` claim is a user (email
 * lower-cased); no email but a non-empty `common_name` is a service token
 * (ADR 0003). Anything else is rejected.
 */
export function identityFromClaims(payload: unknown): AccessVerification {
  const claims = Claims.safeParse(payload);
  if (!claims.success) {
    return { ok: false, reason: "claims_invalid" };
  }
  const { email, common_name: commonName } = claims.data;
  if (email !== undefined && email !== "") {
    const parsed = Email.safeParse(email);
    return parsed.success
      ? { ok: true, identity: { kind: "user", email: parsed.data } }
      : { ok: false, reason: "email_invalid" };
  }
  if (commonName !== undefined && commonName.trim() !== "") {
    return { ok: true, identity: { kind: "service", commonName } };
  }
  return { ok: false, reason: "no_identity" };
}

/** Creates a verifier for the given settings and key getter. */
export function createAccessVerifier(
  settings: AccessSettings,
  getKey: JWTVerifyGetKey,
): AccessVerifier {
  return async (token) => {
    try {
      const { payload } = await jwtVerify(token, getKey, {
        algorithms: ["RS256"],
        issuer: settings.teamDomain,
        audience: settings.aud,
        clockTolerance: CLOCK_TOLERANCE_S,
        requiredClaims: ["exp"],
      });
      return identityFromClaims(payload);
    } catch (error) {
      return { ok: false, reason: rejectionReason(error) };
    }
  };
}
