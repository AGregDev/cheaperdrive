declare namespace Cloudflare {
  interface Env {
    /** Migrations read by vitest.config.ts; parsed with zod before use. */
    TEST_MIGRATIONS: unknown;
  }
}
