import { defineConfig, devices } from "@playwright/test";
import path from "node:path";

// Port 8788, so a running `just dev` (Worker on 8787) does not clash.
const port = 8788;
const baseURL = `http://127.0.0.1:${String(port)}`;
const repoRoot = path.resolve(import.meta.dirname, "..", "..");
const isCI = Boolean(process.env.CI);

/**
 * End-to-end smoke tests against the production-like stack: the built web
 * app served as static assets by the Worker, both from the root
 * wrangler.jsonc, with local D1 and R2 only.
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
    command: `pnpm --filter @cheaperdrive/web build && pnpm exec wrangler dev --ip 127.0.0.1 --port ${String(port)} --show-interactive-dev-session=false`,
    cwd: repoRoot,
    url: `${baseURL}/api/health`,
    reuseExistingServer: !isCI,
    timeout: 180_000,
    env: { WRANGLER_SEND_METRICS: "false" },
  },
});
