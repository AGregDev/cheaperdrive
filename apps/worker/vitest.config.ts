import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import {
  configDefaults,
  defineConfig,
  type ViteUserConfig,
} from "vitest/config";
import { z } from "zod";

// A fake Access team for tests. The JWKS URL below is answered by
// outboundService, so the production createRemoteJWKSet path runs end to end
// without touching the network or a Cloudflare account.
const TEST_TEAM_DOMAIN = "https://test-team.cloudflareaccess.com";
const TEST_AUD = "a".repeat(64);
const TEST_KID = "test-key-1";

export default defineConfig(async (): Promise<ViteUserConfig> => {
  // Relative to the working directory: pnpm runs this package's scripts in apps/worker.
  const migrations = await readD1Migrations("migrations");

  // A fresh RSA key pair on every run, held only in memory: the private key
  // reaches the tests as a binding and is never written to disk.
  const keyPair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  if (!("privateKey" in keyPair)) {
    throw new Error("expected an RSA key pair");
  }
  const Jwk = z.record(z.string(), z.unknown());
  const privateJwk = Jwk.parse(
    await crypto.subtle.exportKey("jwk", keyPair.privateKey),
  );
  const publicJwk = Jwk.parse(
    await crypto.subtle.exportKey("jwk", keyPair.publicKey),
  );
  const jwks = JSON.stringify({
    keys: [{ ...publicJwk, kid: TEST_KID, alg: "RS256", use: "sig" }],
  });
  const certsUrl = `${TEST_TEAM_DOMAIN}/cdn-cgi/access/certs`;

  return {
    plugins: [
      cloudflareTest({
        // Tests run with the production compatibility date from wrangler.jsonc.
        wrangler: { configPath: "../../wrangler.jsonc" },
        miniflare: {
          // Local-only bindings for tests; nothing reaches a Cloudflare account.
          bindings: {
            TEST_MIGRATIONS: migrations,
            TEST_ACCESS_PRIVATE_JWK: { ...privateJwk, kid: TEST_KID },
            ACCESS_TEAM_DOMAIN: TEST_TEAM_DOMAIN,
            ACCESS_AUD: TEST_AUD,
            // Overrides any value from a developer's .dev.vars.
            DEV_ACCESS_EMAIL: "",
            MASTER_KEY: "",
          },
          // Every outgoing fetch lands here: the fake team JWKS, else 404.
          outboundService: (request) =>
            request.url === certsUrl
              ? new Response(jwks, {
                  headers: { "content-type": "application/json" },
                })
              : new Response("no network in tests", { status: 404 }),
        },
      }),
    ],
    test: {
      // Integration tests need the S3 emulator: vitest.integration.config.ts runs them.
      exclude: [...configDefaults.exclude, "test/integration/**"],
      setupFiles: ["./test/apply-migrations.ts"],
      coverage: {
        // Tests run inside workerd, where only istanbul instrumentation works.
        provider: "istanbul",
        include: ["src/**/*.ts"],
        reporter: ["lcov", "text-summary"],
        reportsDirectory: "coverage",
      },
    },
  };
});
