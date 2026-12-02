import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Integration tests against the Garage S3 emulator from compose.yaml
// (`docker compose up -d s3`). They run inside workerd, like production.
//
// The endpoint, bucket and keys are the fixed, test-only values from
// compose.yaml. They are not secrets and only work against that local
// throwaway container.
const s3Bindings = {
  S3_ENDPOINT: "http://127.0.0.1:3900",
  S3_REGION: "us-east-1",
  S3_BUCKET: "cheaperdrive-test",
  S3_ACCESS_KEY_ID: "GK000000000000000000000001",
  S3_SECRET_ACCESS_KEY: `${"0".repeat(63)}1`,
};

export default defineConfig({
  plugins: [
    cloudflareTest({
      // The production compatibility date and flags from wrangler.jsonc.
      wrangler: { configPath: "../../wrangler.jsonc" },
      miniflare: { bindings: s3Bindings },
    }),
  ],
  test: {
    include: ["test/integration/**/*.test.ts"],
    // Multipart uploads move several MiB through the emulator.
    testTimeout: 60_000,
  },
});
