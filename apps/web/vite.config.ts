import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { sizeBudget } from "./build/sizeBudget.ts";
import { thirdPartyNotices } from "./notices/thirdPartyNotices.ts";

// `wrangler dev` (apps/worker) listens here during `just dev`.
const workerDevUrl = "http://127.0.0.1:8787";

// Writes dist/THIRD-PARTY-NOTICES.txt: the hand-written notices (the WASM
// crates and the vendored Hairline kernel), then every npm package in the
// main and worker chunks (ADR 0004).
const notices = thirdPartyNotices({
  headerFile: fileURLToPath(
    new URL("./notices/wasm-crates.txt", import.meta.url),
  ),
});

export default defineConfig({
  plugins: [react(), notices.main, sizeBudget()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        // Vendor chunks that change rarely, so browsers keep them cached
        // across app releases. The higher priority wins when a module
        // matches two groups; everything else stays with the app's chunks.
        codeSplitting: {
          groups: [
            {
              name: "react",
              test: /node_modules[\\/](?:react|react-dom|scheduler)[\\/]/,
              priority: 30,
            },
            {
              name: "react-aria",
              test: /node_modules[\\/](?:react-aria|react-aria-components|react-stately|@react-aria|@react-stately|@react-types|@internationalized)[\\/]/,
              priority: 20,
            },
            {
              name: "tanstack",
              test: /node_modules[\\/]@tanstack[\\/]/,
              priority: 10,
            },
          ],
        },
      },
    },
  },
  // The hash worker is a module worker; the wasm-bindgen glue in it uses
  // `import.meta.url`, which the default "iife" worker format lacks.
  worker: { format: "es", plugins: () => [notices.worker, sizeBudget()] },
  server: {
    // Same routes the Worker runs first in production (wrangler.jsonc
    // `run_worker_first`). Trailing slashes keep `/s/` from matching `/src/`.
    proxy: {
      "/api/": workerDevUrl,
      "/s/": workerDevUrl,
    },
  },
  test: {
    environment: "node",
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      reporter: ["lcov", "text-summary"],
      reportsDirectory: "coverage",
    },
  },
});
