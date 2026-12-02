import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

describe("R2 binding", () => {
  it("returns the requested byte range", async () => {
    await env.BUCKET.put("files/range-test", "hello, world");
    const object = await env.BUCKET.get("files/range-test", {
      range: { offset: 7, length: 5 },
    });
    expect(object).not.toBeNull();
    expect(await object?.text()).toBe("world");
  });
});
