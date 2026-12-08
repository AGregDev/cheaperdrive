import { describe, expect, it } from "vitest";
import {
  budgetMessage,
  MAX_CHUNK_BYTES,
  oversizedChunks,
} from "./sizeBudget.ts";

describe("oversizedChunks", () => {
  it("passes chunks at or under the limit", () => {
    expect(
      oversizedChunks(
        new Map([
          ["a.js", 1],
          ["b.js", MAX_CHUNK_BYTES],
        ]),
      ),
    ).toEqual([]);
  });

  it("lists chunks over the limit, biggest first", () => {
    const sizes = new Map([
      ["small.js", 10],
      ["big.js", MAX_CHUNK_BYTES + 1],
      ["bigger.js", MAX_CHUNK_BYTES + 500],
    ]);
    expect(oversizedChunks(sizes)).toEqual([
      { fileName: "bigger.js", bytes: MAX_CHUNK_BYTES + 500 },
      { fileName: "big.js", bytes: MAX_CHUNK_BYTES + 1 },
    ]);
  });

  it("takes a custom limit and handles an empty build", () => {
    expect(oversizedChunks(new Map([["a.js", 11]]), 10)).toHaveLength(1);
    expect(oversizedChunks(new Map())).toEqual([]);
  });
});

describe("budgetMessage", () => {
  it("names each chunk with its size in kB", () => {
    const message = budgetMessage([
      { fileName: "assets/x.js", bytes: 512_340 },
    ]);
    expect(message).toContain("assets/x.js: 512.34 kB");
    expect(message).toContain("over 500.00 kB");
  });
});
