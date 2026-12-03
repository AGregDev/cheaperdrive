/**
 * Starts the Worker for the e2e tests, cross-platform (run with `node`, which
 * strips the types).
 *
 * 1. Wipes the e2e state folder, so each run starts with an empty local D1
 *    and R2 and the test user signs in for the first time (and so becomes the
 *    owner).
 * 2. Applies the D1 migrations to that folder.
 * 3. Runs `wrangler dev` on 127.0.0.1 with the same folder and the local dev
 *    identity `DEV_ACCESS_EMAIL`, which the Worker honours only on localhost
 *    hosts.
 *
 * Usage: `node apps/e2e/scripts/serve-worker.ts <port> <email>`.
 *
 * `--env-file` points at an empty file, so a developer's own `.dev.vars`
 * (which wrangler would otherwise load) cannot change the test identity or
 * the Access settings.
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const [port, email] = process.argv.slice(2);
if (port === undefined || email === undefined) {
  console.error("Usage: node serve-worker.ts <port> <dev access email>");
  process.exit(2);
}
const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");
const stateDir = path.join(import.meta.dirname, "..", ".wrangler", "state");
const emptyEnvFile = path.join(stateDir, "empty.env");

// Run wrangler's JS entry point with this Node: no shell, no pnpm.cmd shim.
const requireFromRoot = createRequire(path.join(repoRoot, "package.json"));
const wranglerBin = path.join(
  path.dirname(requireFromRoot.resolve("wrangler/package.json")),
  "bin",
  "wrangler.js",
);
const env = { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "true" };

rmSync(stateDir, { recursive: true, force: true });
mkdirSync(stateDir, { recursive: true });
writeFileSync(emptyEnvFile, "");

const migrate = spawnSync(
  process.execPath,
  [
    wranglerBin,
    "d1",
    "migrations",
    "apply",
    "DB",
    "--local",
    "--persist-to",
    stateDir,
  ],
  { cwd: repoRoot, env, stdio: "inherit" },
);
if (migrate.status !== 0) {
  process.exit(migrate.status ?? 1);
}

const dev = spawn(
  process.execPath,
  [
    wranglerBin,
    "dev",
    "--ip",
    "127.0.0.1",
    "--port",
    port,
    "--persist-to",
    stateDir,
    "--env-file",
    emptyEnvFile,
    "--var",
    `DEV_ACCESS_EMAIL:${email}`,
    "--show-interactive-dev-session=false",
  ],
  { cwd: repoRoot, env, stdio: "inherit" },
);

const signals: NodeJS.Signals[] = ["SIGINT", "SIGTERM"];
for (const signal of signals) {
  process.on(signal, () => dev.kill(signal));
}
dev.on("exit", (code) => process.exit(code ?? 0));
