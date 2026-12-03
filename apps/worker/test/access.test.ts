import {
  base64url,
  exportJWK,
  SignJWT,
  type FetchImplementation,
  type JWK,
  type JWTPayload,
} from "jose";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  createAccessJwks,
  createAccessVerifier,
  identityFromClaims,
  type AccessVerifier,
} from "../src/access";

const TEAM = "https://unit-team.cloudflareaccess.com";
const AUD = "b".repeat(64);
const settings = { teamDomain: TEAM, aud: AUD };

async function rsaKeyPair(): Promise<CryptoKeyPair> {
  const pair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  if (!("privateKey" in pair)) {
    throw new Error("expected a key pair");
  }
  return pair;
}

interface TokenOptions {
  kid?: string;
  key?: CryptoKey;
  iss?: string;
  aud?: string;
  exp?: number;
  nbf?: number;
}

let known: CryptoKeyPair;
let other: CryptoKeyPair;
let knownJwk: JWK;
let otherJwk: JWK;

beforeAll(async () => {
  known = await rsaKeyPair();
  other = await rsaKeyPair();
  knownJwk = { ...(await exportJWK(known.publicKey)), kid: "k1", alg: "RS256" };
  otherJwk = { ...(await exportJWK(other.publicKey)), kid: "k2", alg: "RS256" };
});

afterEach(() => {
  vi.useRealTimers();
});

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

function sign(claims: JWTPayload, options: TokenOptions = {}): Promise<string> {
  const now = nowSeconds();
  const jwt = new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256", kid: options.kid ?? "k1" })
    .setIssuer(options.iss ?? TEAM)
    .setAudience([options.aud ?? AUD])
    .setIssuedAt(now)
    .setExpirationTime(options.exp ?? now + 3600);
  if (options.nbf !== undefined) {
    jwt.setNotBefore(options.nbf);
  }
  return jwt.sign(options.key ?? known.privateKey);
}

/** A JWKS served through jose's real remote code, with a request counter. */
function servedJwks(keys: () => JWK[]): {
  verifier: AccessVerifier;
  fetches: () => number;
} {
  let count = 0;
  const fetchJwks: FetchImplementation = (url) => {
    count += 1;
    expect(url).toBe(`${TEAM}/cdn-cgi/access/certs`);
    return Promise.resolve(Response.json({ keys: keys() }));
  };
  const jwks = createAccessJwks(TEAM, { fetch: fetchJwks });
  return {
    verifier: createAccessVerifier(settings, jwks),
    fetches: () => count,
  };
}

const user = { email: "Alex@Example.com", sub: "user-sub" };

describe("Access JWT verification", () => {
  it("accepts a valid user token and lower-cases the email", async () => {
    const { verifier, fetches } = servedJwks(() => [knownJwk]);
    expect(await verifier(await sign(user))).toEqual({
      ok: true,
      identity: { kind: "user", email: "alex@example.com" },
    });
    // The key set is cached: a second token makes no new request.
    await verifier(await sign(user));
    expect(fetches()).toBe(1);
  });

  it("rejects a wrong audience", async () => {
    const { verifier } = servedJwks(() => [knownJwk]);
    expect(await verifier(await sign(user, { aud: "c".repeat(64) }))).toEqual({
      ok: false,
      reason: "ERR_JWT_CLAIM_VALIDATION_FAILED:aud",
    });
  });

  it("rejects a wrong issuer", async () => {
    const { verifier } = servedJwks(() => [knownJwk]);
    expect(
      await verifier(
        await sign(user, { iss: "https://evil.cloudflareaccess.com" }),
      ),
    ).toEqual({ ok: false, reason: "ERR_JWT_CLAIM_VALIDATION_FAILED:iss" });
  });

  it("rejects an expired token beyond the 30 s tolerance", async () => {
    const { verifier } = servedJwks(() => [knownJwk]);
    expect(
      await verifier(await sign(user, { exp: nowSeconds() - 120 })),
    ).toEqual({ ok: false, reason: "ERR_JWT_EXPIRED" });
  });

  it("accepts a token expired within the tolerance", async () => {
    const { verifier } = servedJwks(() => [knownJwk]);
    const result = await verifier(await sign(user, { exp: nowSeconds() - 10 }));
    expect(result.ok).toBe(true);
  });

  it("rejects a token whose nbf is in the future", async () => {
    const { verifier } = servedJwks(() => [knownJwk]);
    expect(
      await verifier(await sign(user, { nbf: nowSeconds() + 120 })),
    ).toEqual({ ok: false, reason: "ERR_JWT_CLAIM_VALIDATION_FAILED:nbf" });
  });

  it("rejects a token without exp", async () => {
    const { verifier } = servedJwks(() => [knownJwk]);
    const token = await new SignJWT(user)
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer(TEAM)
      .setAudience(AUD)
      .sign(known.privateKey);
    expect(await verifier(token)).toEqual({
      ok: false,
      reason: "ERR_JWT_CLAIM_VALIDATION_FAILED:exp",
    });
  });

  it("rejects alg none", async () => {
    const { verifier } = servedJwks(() => [knownJwk]);
    const encode = (value: unknown) =>
      base64url.encode(new TextEncoder().encode(JSON.stringify(value)));
    const payload = {
      ...user,
      iss: TEAM,
      aud: [AUD],
      exp: nowSeconds() + 3600,
    };
    const token = `${encode({ alg: "none", kid: "k1" })}.${encode(payload)}.`;
    expect(await verifier(token)).toEqual({
      ok: false,
      reason: "ERR_JOSE_ALG_NOT_ALLOWED",
    });
  });

  it("rejects HS256 signed with the public key (algorithm confusion)", async () => {
    const { verifier } = servedJwks(() => [knownJwk]);
    const exported = await crypto.subtle.exportKey("spki", known.publicKey);
    if (!(exported instanceof ArrayBuffer)) {
      throw new Error("expected SPKI bytes");
    }
    const spki = new Uint8Array(exported);
    const token = await new SignJWT(user)
      .setProtectedHeader({ alg: "HS256", kid: "k1" })
      .setIssuer(TEAM)
      .setAudience(AUD)
      .setExpirationTime(nowSeconds() + 3600)
      .sign(spki);
    expect(await verifier(token)).toEqual({
      ok: false,
      reason: "ERR_JOSE_ALG_NOT_ALLOWED",
    });
  });

  it("rejects a tampered signature", async () => {
    const { verifier } = servedJwks(() => [knownJwk]);
    const [header, payload, signature] = (await sign(user)).split(".");
    const bytes = base64url.decode(signature ?? "");
    bytes[10] = (bytes[10] ?? 0) ^ 0xff;
    const token = `${header ?? ""}.${payload ?? ""}.${base64url.encode(bytes)}`;
    expect(await verifier(token)).toEqual({
      ok: false,
      reason: "ERR_JWS_SIGNATURE_VERIFICATION_FAILED",
    });
  });

  it("rejects a tampered payload", async () => {
    const { verifier } = servedJwks(() => [knownJwk]);
    const [header, , signature] = (await sign(user)).split(".");
    const forged = base64url.encode(
      new TextEncoder().encode(
        JSON.stringify({
          email: "owner@example.com",
          iss: TEAM,
          aud: [AUD],
          exp: nowSeconds() + 3600,
        }),
      ),
    );
    expect(
      await verifier(`${header ?? ""}.${forged}.${signature ?? ""}`),
    ).toEqual({ ok: false, reason: "ERR_JWS_SIGNATURE_VERIFICATION_FAILED" });
  });

  it.each(["not-a-jwt", "a.b.c", "....", "eyJhbGciOiJSUzI1NiJ9.e30"])(
    "rejects the malformed token %s",
    async (token) => {
      const { verifier } = servedJwks(() => [knownJwk]);
      const result = await verifier(token);
      expect(result.ok).toBe(false);
    },
  );

  it("rejects a token signed by another key that reuses a known kid", async () => {
    const { verifier } = servedJwks(() => [knownJwk]);
    expect(
      await verifier(await sign(user, { key: other.privateKey, kid: "k1" })),
    ).toEqual({ ok: false, reason: "ERR_JWS_SIGNATURE_VERIFICATION_FAILED" });
  });

  it("refetches at most once a minute for an unknown kid", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-03T10:00:00Z"));
    let keys = [knownJwk];
    const { verifier, fetches } = servedJwks(() => keys);

    expect((await verifier(await sign(user))).ok).toBe(true);
    expect(fetches()).toBe(1);

    // Within the cooldown an unknown kid causes no request at all.
    const unknown = await sign(user, { key: other.privateKey, kid: "k2" });
    expect(await verifier(unknown)).toEqual({
      ok: false,
      reason: "ERR_JWKS_NO_MATCHING_KEY",
    });
    expect(fetches()).toBe(1);

    // After the cooldown: one refetch, still unknown, so 401.
    vi.setSystemTime(new Date("2026-12-03T10:01:01Z"));
    const later = await sign(user, { key: other.privateKey, kid: "k2" });
    expect((await verifier(later)).ok).toBe(false);
    expect(fetches()).toBe(2);
    expect((await verifier(later)).ok).toBe(false);
    expect(fetches()).toBe(2);

    // Key rotation: once the new key is published, the next refetch finds it.
    keys = [knownJwk, otherJwk];
    vi.setSystemTime(new Date("2026-12-03T10:02:02Z"));
    const rotated = await sign(user, { key: other.privateKey, kid: "k2" });
    expect((await verifier(rotated)).ok).toBe(true);
    expect(fetches()).toBe(3);
  });

  it("maps a service token (common_name, empty sub, no email) to a service identity", async () => {
    const { verifier } = servedJwks(() => [knownJwk]);
    const token = await sign({ common_name: "abc123.access", sub: "" });
    expect(await verifier(token)).toEqual({
      ok: true,
      identity: { kind: "service", commonName: "abc123.access" },
    });
  });

  it("rejects a token with neither email nor common_name", async () => {
    const { verifier } = servedJwks(() => [knownJwk]);
    expect(await verifier(await sign({ sub: "x" }))).toEqual({
      ok: false,
      reason: "no_identity",
    });
  });
});

describe("identityFromClaims", () => {
  it("prefers email over common_name", () => {
    expect(
      identityFromClaims({ email: "a@example.com", common_name: "svc" }),
    ).toEqual({ ok: true, identity: { kind: "user", email: "a@example.com" } });
  });

  it("rejects a non-ASCII look-alike instead of folding it into an ASCII email", () => {
    // U+212A KELVIN SIGN lower-cases to "k"; it must not become kate@example.com.
    expect(identityFromClaims({ email: "\u212Aate@example.com" })).toEqual({
      ok: false,
      reason: "email_invalid",
    });
    expect(identityFromClaims({ email: "kate@ex\u212Ample.com" })).toEqual({
      ok: false,
      reason: "email_invalid",
    });
  });

  it("rejects an invalid email and wrongly typed claims", () => {
    expect(identityFromClaims({ email: "nope" })).toEqual({
      ok: false,
      reason: "email_invalid",
    });
    expect(identityFromClaims({ email: 42 })).toEqual({
      ok: false,
      reason: "claims_invalid",
    });
    expect(identityFromClaims({ common_name: "  " })).toEqual({
      ok: false,
      reason: "no_identity",
    });
  });
});
