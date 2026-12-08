// WCAG 2.x contrast of sRGB hex colours, for the token contrast test.

/** A `#rgb` or `#rrggbb` colour (no alpha). */
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/iu;

/** Thrown for a colour that is not `#rgb` or `#rrggbb`. */
export class InvalidHexColourError extends Error {
  /** @param colour The value that could not be read. */
  constructor(readonly colour: string) {
    super(`Not an opaque hex colour (#rgb or #rrggbb): ${colour}`);
    this.name = "InvalidHexColourError";
  }
}

/**
 * The 8-bit red, green and blue channels of a hex colour.
 * @param hex `#rgb` or `#rrggbb`, any case.
 * @returns Three numbers from 0 to 255.
 * @throws {InvalidHexColourError} For any other value.
 */
function channels(hex: string): [number, number, number] {
  if (!HEX.test(hex)) throw new InvalidHexColourError(hex);
  // `#abc` is short for `#aabbcc`; the pattern above allows ASCII only.
  const digits =
    hex.length === 4 ? hex.slice(1).replace(/./gu, "$&$&") : hex.slice(1);
  return [
    Number.parseInt(digits.slice(0, 2), 16),
    Number.parseInt(digits.slice(2, 4), 16),
    Number.parseInt(digits.slice(4, 6), 16),
  ];
}

/**
 * The relative luminance of an sRGB colour, as WCAG 2.x defines it.
 * @param hex `#rgb` or `#rrggbb`.
 * @returns 0 for black to 1 for white.
 * @throws {InvalidHexColourError} For any other value.
 */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = channels(hex).map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

/**
 * The WCAG 2.x contrast ratio of two colours; the order does not matter.
 * @param a `#rgb` or `#rrggbb`.
 * @param b `#rgb` or `#rrggbb`.
 * @returns From 1 (same luminance) to 21 (black on white).
 * @throws {InvalidHexColourError} For any other value.
 */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
