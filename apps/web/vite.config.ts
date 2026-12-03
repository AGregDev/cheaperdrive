import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// `wrangler dev` (apps/worker) listens here during `just dev`.
const workerDevUrl = "http://127.0.0.1:8787";

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rolldownOptions: {
      input: {
        main: "index.html",
        // Nothing imports hashFile yet, so it is its own entry: the build
        // then always bundles the hash worker and the BLAKE3 WebAssembly
        // module. Remove this entry once the upload UI imports hashFile.
        hash: "src/hash/hashFile.ts",
      },
      // Keep the entry's exports, or tree-shaking empties the hash entry.
      preserveEntrySignatures: "exports-only",
    },
  },
  // The hash worker is a module worker; the wasm-bindgen glue in it uses
  // `import.meta.url`, which the default "iife" worker format lacks.
  worker: { format: "es" },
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
