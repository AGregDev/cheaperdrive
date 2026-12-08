// A Vite plugin that fails the build when a JavaScript chunk is too big.
//
// The budget is the size Vite warns about (500 kB, counted as 1000 bytes per
// kB), but as an error, so CI (`just build`) catches a bundle that grew back.
// Sizes are of the minified code, as Vite reports them; the hash worker is a
// separate build and is checked too.

import type { Plugin } from "vite";

/** The most minified bytes a JavaScript chunk may have: 500 kB as Vite counts. */
export const MAX_CHUNK_BYTES = 500_000;

/** A JavaScript chunk that is over the budget. */
export interface OversizedChunk {
  /** The file name in the build output, for example `assets/index-X.js`. */
  readonly fileName: string;
  /** The size in bytes of the minified code. */
  readonly bytes: number;
}

/**
 * Finds the chunks that are over the size budget.
 * @param sizes The chunks of one build: file name and size in bytes.
 * @param limit The most bytes a chunk may have; a chunk of exactly this size
 *   passes.
 * @returns The chunks over the limit, biggest first. Empty when all fit.
 */
export function oversizedChunks(
  sizes: ReadonlyMap<string, number>,
  limit: number = MAX_CHUNK_BYTES,
): OversizedChunk[] {
  return [...sizes]
    .filter(([, bytes]) => bytes > limit)
    .map(([fileName, bytes]) => ({ fileName, bytes }))
    .sort((a, b) => b.bytes - a.bytes || a.fileName.localeCompare(b.fileName));
}

/**
 * The message of the build error for oversized chunks.
 * @param offenders The chunks over the limit.
 * @param limit The limit, in bytes.
 * @returns A multi-line message that names each chunk and its size in kB.
 */
export function budgetMessage(
  offenders: readonly OversizedChunk[],
  limit: number = MAX_CHUNK_BYTES,
): string {
  const kb = (bytes: number): string => (bytes / 1000).toFixed(2);
  const lines = offenders.map((o) => `  ${o.fileName}: ${kb(o.bytes)} kB`);
  return [
    `Size budget exceeded: ${String(offenders.length)} JavaScript chunk(s) ` +
      `over ${kb(limit)} kB minified:`,
    ...lines,
    "Split the code (dynamic import(), build.rolldownOptions.output.codeSplitting) " +
      "or drop a dependency.",
  ].join("\n");
}

/**
 * Creates the plugin: after the bundle is written, throws when any JS chunk
 * is over the budget. Runs only in `vite build`. Put the result in `plugins`
 * and in `worker.plugins`, so the hash worker is checked too.
 * @param limit The most minified bytes per chunk.
 * @returns The plugin.
 */
export function sizeBudget(limit: number = MAX_CHUNK_BYTES): Plugin {
  return {
    name: "cheaperdrive:size-budget",
    apply: "build",
    writeBundle(_options, bundle) {
      const sizes = new Map<string, number>();
      for (const output of Object.values(bundle)) {
        if (output.type === "chunk") {
          sizes.set(output.fileName, Buffer.byteLength(output.code, "utf8"));
        }
      }
      const offenders = oversizedChunks(sizes, limit);
      if (offenders.length > 0) this.error(budgetMessage(offenders, limit));
    },
  };
}
