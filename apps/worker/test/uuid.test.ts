import { describe, expect, it } from "vitest";
import { z } from "zod";
import { uuidv7, uuidv7Timestamp } from "../src/uuid";

const V7 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

describe("uuidv7", () => {
  it("is lower-case canonical with version 7 and variant 10", () => {
    for (let index = 0; index < 100; index += 1) {
      const id = uuidv7();
      expect(id).toMatch(V7);
      expect(z.uuid().safeParse(id).success).toBe(true);
    }
  });

  it("encodes the millisecond timestamp in the first 48 bits", () => {
    const now = 1_764_633_600_123;
    const id = uuidv7(now);
    expect(uuidv7Timestamp(id)).toBe(now);
    expect(id.slice(0, 13)).toBe("019adc5b-e07b");
  });

  it("handles the ends of the 48-bit range", () => {
    expect(uuidv7(0).slice(0, 13)).toBe("00000000-0000");
    expect(uuidv7(2 ** 48 - 1).slice(0, 13)).toBe("ffffffff-ffff");
    expect(() => uuidv7(2 ** 48)).toThrow(RangeError);
    expect(() => uuidv7(-1)).toThrow(RangeError);
    expect(() => uuidv7(1.5)).toThrow(RangeError);
  });

  it("sorts by time across milliseconds", () => {
    const ids = [3, 1, 2].map((offset) => uuidv7(1_700_000_000_000 + offset));
    expect([...ids].sort()).toEqual([ids[1], ids[2], ids[0]]);
  });

  it("is random within a millisecond", () => {
    const ids = new Set(
      Array.from({ length: 1000 }, () => uuidv7(1_700_000_000_000)),
    );
    expect(ids.size).toBe(1000);
  });
});
