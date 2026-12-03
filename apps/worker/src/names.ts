/**
 * Name helpers shared by every slice that stores folder or file names
 * (ADR 0019, "Names").
 */

/**
 * The case-insensitive uniqueness key of a file or folder name (ADR 0019):
 * NFC, then `toLowerCase()`, then trailing dots and spaces removed, because
 * Windows ignores them. It may be empty (for example for `"..."`); callers
 * decide what to do then.
 */
export function nameKey(name: string): string {
  return name
    .normalize("NFC")
    .toLowerCase()
    .replace(/[. ]+$/u, "");
}
