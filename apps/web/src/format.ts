// Sizes and dates for people, formatted with Intl in the browser's locale.

export { formatSize } from "@cheaperdrive/api";

/**
 * Formats a Unix time in milliseconds as a medium date and a short time.
 * @param ms Unix time in milliseconds.
 * @param locale The locale; the browser's by default.
 * @param timeZone The time zone; the browser's by default.
 * @returns For example `Jan 1, 2026, 9:30 AM` in `en-US`.
 */
export function formatDateTime(
  ms: number,
  locale?: string,
  timeZone?: string,
): string {
  const options: Intl.DateTimeFormatOptions = {
    dateStyle: "medium",
    timeStyle: "short",
  };
  if (timeZone !== undefined) options.timeZone = timeZone;
  return new Intl.DateTimeFormat(locale, options).format(new Date(ms));
}

/**
 * Formats a Unix time in milliseconds as a medium date.
 * @param ms Unix time in milliseconds.
 * @param locale The locale; the browser's by default.
 * @param timeZone The time zone; the browser's by default.
 * @returns For example `Jan 1, 2026` in `en-US`.
 */
export function formatDate(
  ms: number,
  locale?: string,
  timeZone?: string,
): string {
  const options: Intl.DateTimeFormatOptions = { dateStyle: "medium" };
  if (timeZone !== undefined) options.timeZone = timeZone;
  return new Intl.DateTimeFormat(locale, options).format(new Date(ms));
}
