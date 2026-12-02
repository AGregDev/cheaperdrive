import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  // Relative to the working directory: pnpm runs this package's scripts in apps/worker.
  const migrations = await readD1Migrations("migrations");
  return {
    plugins: [
      cloudflareTest({
        // Tests run with the production compatibility date from wrangler.jsonc.
        wrangler: { configPath: "../../wrangler.jsonc" },
        miniflare: {
          // Local-only bindings for tests; nothing reaches a Cloudflare account.
          bindings: { TEST_MIGRATIONS: migrations },
        },
      }),
    ],
    test: {
      setupFiles: ["./test/apply-migrations.ts"],
    },
  };
});
