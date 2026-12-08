// Folder tab tints: each folder keeps one of the six pale tints, chosen from
// a stable hash of its ID. Tints are decoration on tabs only, never a signal.

import "./tint.css";

/** The six tints, in the order of the `--color-tint-*` tokens. */
export const TINTS = [
  "rose",
  "apricot",
  "butter",
  "mint",
  "sky",
  "lilac",
] as const;

/** One of the six tint names. */
export type Tint = (typeof TINTS)[number];

/**
 * FNV-1a, 32 bits, over the UTF-16 code units of a string.
 * @param text Any string.
 * @returns An unsigned 32-bit hash; the same text always gives the same hash.
 */
export function fnv1a32(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * The tint of a folder. Pure: the same ID gives the same tint on every
 * device and in every session.
 * @param folderId The folder's ID.
 * @returns One of {@link TINTS}.
 */
export function tintFor(folderId: string): Tint {
  return TINTS[fnv1a32(folderId) % TINTS.length] ?? "mint";
}

/**
 * The class that sets `--cd-tint` to a tint's token (see tint.css).
 * @param tint The tint.
 * @returns For example `cd-tint--rose`.
 */
export function tintClass(tint: Tint): string {
  return `cd-tint--${tint}`;
}
