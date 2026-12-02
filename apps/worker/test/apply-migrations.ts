import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { z } from "zod";

const Migrations = z.array(
  z.object({ name: z.string(), queries: z.array(z.string()) }),
);

await applyD1Migrations(env.DB, Migrations.parse(env.TEST_MIGRATIONS));
