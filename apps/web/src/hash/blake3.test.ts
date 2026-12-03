/// <reference types="node" />
// Hash parity: the generated WebAssembly module, loaded in Node, must match
// the official BLAKE3 test vectors that crates/hash/tests/vectors.rs checks.

import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { Blake3Hasher, blake3Hex, hashBlob, loadBlake3Sync } from "./blake3";

const vectorsSchema = z.object({
  cases: z.array(
    z.object({
      input_len: z.number().int().nonnegative(),
      hash: z.string().regex(/^[0-9a-f]{64}$/),
    }),
  ),
});

const vectors = vectorsSchema.parse(
  JSON.parse(
    readFileSync(
      new URL("../../../../crates/hash/tests/vectors.json", import.meta.url),
      "utf8",
    ),
  ),
).cases;

/**
 * The test-vector input: byte `i` is `i % 251`.
 * @param length Number of bytes.
 * @returns The input bytes.
 */
function input(length: number): Uint8Array<ArrayBuffer> {
  return Uint8Array.from({ length }, (_, i) => i % 251);
}

/**
 * Hashes `data` with one `update` call per `step` bytes.
 * @param data The input.
 * @param step Bytes per update.
 * @returns The hex digest.
 */
function hashInSteps(data: Uint8Array, step: number): string {
  const hasher = new Blake3Hasher();
  try {
    for (let offset = 0; offset < data.length; offset += step) {
      hasher.update(data.subarray(offset, offset + step));
    }
    return hasher.finalizeHex();
  } finally {
    hasher.free();
  }
}

beforeAll(() => {
  loadBlake3Sync(
    readFileSync(new URL("./generated/blake3_bg.wasm", import.meta.url)),
  );
});

describe("BLAKE3 WebAssembly module", () => {
  it("reads all 22 official vectors", () => {
    expect(vectors.map((v) => v.input_len)).toEqual([
      0, 1, 1023, 1024, 1025, 2048, 2049, 3072, 3073, 4096, 4097, 5120, 5121,
      6144, 6145, 7168, 7169, 8192, 8193, 16384, 31744, 102400,
    ]);
  });

  it.each(vectors)("one-shot matches the vector for $input_len bytes", (v) => {
    expect(blake3Hex(input(v.input_len))).toBe(v.hash);
  });

  it.each(vectors)(
    "chunked updates match the vector for $input_len bytes",
    (v) => {
      const data = input(v.input_len);
      for (const step of [1, 63, 64, 1023, 1025]) {
        expect(hashInSteps(data, step), `step ${String(step)}`).toBe(v.hash);
      }
    },
  );

  it("finalizeHex can be called again after more input", () => {
    const hasher = new Blake3Hasher();
    hasher.update(new TextEncoder().encode("ab"));
    const partial = hasher.finalizeHex();
    hasher.update(new TextEncoder().encode("c"));
    expect(partial).toBe(blake3Hex(new TextEncoder().encode("ab")));
    expect(hasher.finalizeHex()).toBe(
      "6437b3ac38465133ffb63b75273a8db548c558465d79db03fd359c6cd5bd9d85",
    );
    hasher.free();
  });
});

describe("hashBlob", () => {
  it("streams a blob to the same digest as one-shot", async () => {
    const data = input(102400);
    const expected = vectors.find((v) => v.input_len === 102400)?.hash;
    await expect(hashBlob(new Blob([data]))).resolves.toBe(expected);
  });

  it("hashes an empty blob", async () => {
    await expect(hashBlob(new Blob([]))).resolves.toBe(
      "af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262",
    );
  });

  it("reports progress about every interval", async () => {
    const parts = Array.from({ length: 10 }, () => input(1000));
    const reports: number[] = [];
    await hashBlob(new Blob(parts), {
      progressIntervalBytes: 3000,
      onProgress: (bytes) => reports.push(bytes),
    });
    expect(reports.length).toBeGreaterThanOrEqual(2);
    expect(
      reports.every((bytes, i) => i === 0 || bytes > (reports[i - 1] ?? 0)),
    ).toBe(true);
    expect(reports.every((bytes) => bytes <= 10000)).toBe(true);
  });
});
