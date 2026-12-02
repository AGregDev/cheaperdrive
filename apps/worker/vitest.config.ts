import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import {
  configDefaults,
  defineConfig,
  type ViteUserConfig,
} from "vitest/config";

export default defineConfig(async (): Promise<ViteUserConfig> => {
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
