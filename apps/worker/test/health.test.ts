import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const Health = z.object({ status: z.literal("ok") });

describe("GET /api/health", () => {
  it("returns 200 with status ok", async () => {
    const response = await exports.default.fetch(
      "https://cheaperdrive.test/api/health",
    );
    expect(response.status).toBe(200);
    expect(Health.parse(await response.json())).toEqual({ status: "ok" });
  });
});
