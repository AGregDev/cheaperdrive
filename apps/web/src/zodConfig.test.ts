import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import "./zodConfig";

describe("zodConfig", () => {
  it("turns zod's JIT off, so the CSP needs no 'unsafe-eval'", () => {
    expect(z.config().jitless).toBe(true);
  });

  it("builds and parses an object schema without calling Function", () => {
    const spy = vi.spyOn(globalThis, "Function");
    const schema = z.object({ name: z.string() });
    expect(schema.parse({ name: "a" })).toEqual({ name: "a" });
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
