/**
 * Name helpers shared by every slice that stores folder or file names
 * (ADR 0019, "Names"). The rules live in `@cheaperdrive/api` so the web app
 * checks names the same way; numbering for `onConflict: rename` lives here.
 */
import { MAX_NAME_BYTES } from "@cheaperdrive/api";

export { nameKey, nameProblem } from "@cheaperdrive/api";

const encoder = new TextEncoder();

/** Length of `text` in UTF-8 bytes. */
export function utf8Length(text: string): number {
  return encoder.encode(text).length;
}

/**
 * Splits a name before its last dot: `archive.tar.gz` gives `archive.tar`
 * and `.gz`. A dot at the very start is not an extension (`.bashrc` has
 * none), and neither is a name without dots.
 */
export function splitExtension(name: string): { base: string; ext: string } {
  const dot = name.lastIndexOf(".");
  return dot > 0
    ? { base: name.slice(0, dot), ext: name.slice(dot) }
    : { base: name, ext: "" };
}

/**
 * The `n`th numbered form of a name for `onConflict: rename`:
 * `base (n).ext`, in NFC. The base loses code points from its end until the
 * result fits in {@link MAX_NAME_BYTES} UTF-8 bytes. When the extension alone
 * leaves no room, the whole name is treated as the base.
 */
export function numberedName(name: string, n: number): string {
  const nfc = name.normalize("NFC");
  const suffix = ` (${String(n)})`;
  let { base, ext } = splitExtension(nfc);
  if (utf8Length(suffix + ext) >= MAX_NAME_BYTES) {
    base = nfc;
    ext = "";
  }
  const points = Array.from(base);
  let bytes = utf8Length(base) + utf8Length(suffix + ext);
  while (points.length > 0 && bytes > MAX_NAME_BYTES) {
    bytes -= utf8Length(points.pop() ?? "");
  }
  return `${points.join("")}${suffix}${ext}`.normalize("NFC");
}
