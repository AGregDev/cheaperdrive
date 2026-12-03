import { defineConfig, devices } from "@playwright/test";
import path from "node:path";
import { E2E_EMAIL } from "./e2e-user";

// Port 8788, so a running `just dev` (Worker on 8787) does not clash.
const port = 8788;
const baseURL = `http://127.0.0.1:${String(port)}`;
const repoRoot = path.resolve(import.meta.dirname, "..", "..");
const isCI = Boolean(process.env.CI);

/**
 * End-to-end smoke tests against the production-like stack: the built web
 * app served as static assets by the Worker, both from the root
 * wrangler.jsonc, with local D1 and R2 only.
 *
 * scripts/serve-worker.ts wipes apps/e2e/.wrangler/state, applies the D1
 * migrations there and starts `wrangler dev` with the local dev identity
 * (DEV_ACCESS_EMAIL), so every run signs in as a brand-new owner.
 */
export default defineConfig({
  testDir: "tests",
  forbidOnly: isCI,
  // Flaky tests are fixed, not retried.
  retries: 0,
  reporter: isCI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `pnpm --filter @cheaperdrive/web build && node apps/e2e/scripts/serve-worker.ts ${String(port)} ${E2E_EMAIL}`,
    cwd: repoRoot,
    url: `${baseURL}/api/health`,
    reuseExistingServer: !isCI,
    timeout: 180_000,
    env: { WRANGLER_SEND_METRICS: "false" },
  },
});
