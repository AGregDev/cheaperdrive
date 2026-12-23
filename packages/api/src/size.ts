// Sizes for people, shared by the web app and the share page.
//
// Sizes use decimal (SI) units: 1 kB = 1000 bytes, 1 MB = 1000 kB. Intl has
// these units built in (it has none for KiB or MiB), and they match what
// phones and most operating systems show.

/** Decimal units from bytes to petabytes, as Intl names them. */
const UNITS: readonly string[] = [
  "byte",
  "kilobyte",
  "megabyte",
  "gigabyte",
  "terabyte",
  "petabyte",
];

/**
 * Formats a byte count, for example `512 bytes`, `1.5 kB` or `12 MB`.
 * Values under 10 keep one decimal, larger ones none.
 * @param bytes A non-negative byte count.
 * @param locale The locale; the runtime's by default.
 * @returns The size for people.
 */
export function formatSize(bytes: number, locale?: string): string {
  let unitIndex = 0;
  let value = bytes;
  while (value >= 1000 && unitIndex < UNITS.length - 1) {
    value /= 1000;
    unitIndex++;
  }
  // Rounding 999.95 kB up would print "1,000 kB": move up a unit instead.
  if (
    unitIndex > 0 &&
    Math.round(value) >= 1000 &&
    unitIndex < UNITS.length - 1
  ) {
    value /= 1000;
    unitIndex++;
  }
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit: UNITS[unitIndex] ?? "byte",
    unitDisplay: unitIndex === 0 ? "long" : "short",
    maximumFractionDigits: unitIndex === 0 || value >= 10 ? 0 : 1,
  }).format(value);
}
