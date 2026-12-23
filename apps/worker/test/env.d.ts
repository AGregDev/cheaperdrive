declare namespace Cloudflare {
  interface Env {
    /** Migrations read by vitest.config.ts; parsed with zod before use. */
    TEST_MIGRATIONS: unknown;
    /** Private JWK generated in vitest.config.ts for the fake Access team; parsed with zod. */
    TEST_ACCESS_PRIVATE_JWK: unknown;
    /** Set by vitest.config.ts to the fake Access team. */
    ACCESS_TEAM_DOMAIN: string;
    /** Set by vitest.config.ts to the fake Access AUD tag. */
    ACCESS_AUD: string;
    /** Unset in tests unless a test sets it. */
    MASTER_KEY: string;
    /** Empty in tests unless a test sets it. */
    DEV_ACCESS_EMAIL: string;
  }
}
