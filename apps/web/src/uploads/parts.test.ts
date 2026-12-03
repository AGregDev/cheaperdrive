import { MIN_PART_SIZE, type UploadSession } from "@cheaperdrive/api";
import { describe, expect, it } from "vitest";
import { missingParts, PartPlanError, planParts, storedBytes } from "./parts";

const MiB = 1024 * 1024;

/** A session for `size` bytes with 8 MiB parts and the given stored parts. */
function session(
  size: number,
  parts: UploadSession["parts"] = [],
): UploadSession {
  return {
    id: "01938a6e-7a00-7000-8000-000000000010",
    fileId: "01938a6e-7a00-7000-8000-000000000011",
    folderId: "01938a6e-7a00-7000-8000-000000000012",
    name: "file.bin",
    size,
    partSize: MIN_PART_SIZE,
    partCount: size === 0 ? 0 : Math.ceil(size / MIN_PART_SIZE),
    status: "active",
    expiresAt: 0,
    parts,
  };
}

describe("planParts", () => {
  it("splits 20 MiB into 8, 8 and 4 MiB parts", () => {
    expect(planParts(20 * MiB, 8 * MiB, 3)).toEqual([
      { partNumber: 1, start: 0, end: 8 * MiB },
      { partNumber: 2, start: 8 * MiB, end: 16 * MiB },
      { partNumber: 3, start: 16 * MiB, end: 20 * MiB },
    ]);
  });

  it("gives an exact multiple equal parts", () => {
    const parts = planParts(16 * MiB, 8 * MiB, 2);
    expect(parts.map((p) => p.end - p.start)).toEqual([8 * MiB, 8 * MiB]);
  });

  it("gives a small file one part of its own size", () => {
    expect(planParts(5, 8 * MiB, 1)).toEqual([
      { partNumber: 1, start: 0, end: 5 },
    ]);
  });

  it("gives an empty file no parts", () => {
    expect(planParts(0, 8 * MiB, 0)).toEqual([]);
  });

  it("covers every byte once, in order", () => {
    const size = 3 * 8 * MiB + 1;
    const parts = planParts(size, 8 * MiB, 4);
    expect(parts[0]?.start).toBe(0);
    expect(parts.at(-1)?.end).toBe(size);
    for (let i = 1; i < parts.length; i++) {
      expect(parts[i]?.start).toBe(parts[i - 1]?.end);
    }
  });

  it.each([
    [20 * MiB, 8 * MiB, 2],
    [20 * MiB, 8 * MiB, 4],
    [0, 8 * MiB, 1],
    [5, 0, 1],
  ])("rejects size %i with part size %i and %i parts", (size, partSize, n) => {
    expect(() => planParts(size, partSize, n)).toThrow(PartPlanError);
  });
});

describe("missingParts", () => {
  it("returns every part for a new session", () => {
    expect(missingParts(session(20 * MiB)).map((p) => p.partNumber)).toEqual([
      1, 2, 3,
    ]);
  });

  it("leaves out parts stored with the right size", () => {
    const s = session(20 * MiB, [
      { partNumber: 1, size: 8 * MiB },
      { partNumber: 3, size: 4 * MiB },
    ]);
    expect(missingParts(s).map((p) => p.partNumber)).toEqual([2]);
    expect(storedBytes(s)).toBe(12 * MiB);
  });

  it("sends a part again when its stored size is wrong", () => {
    const s = session(20 * MiB, [{ partNumber: 1, size: 1 }]);
    expect(missingParts(s).map((p) => p.partNumber)).toEqual([1, 2, 3]);
  });
});
