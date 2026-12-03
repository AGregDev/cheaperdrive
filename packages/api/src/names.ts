/**
 * Folder and file name rules (ADR 0019, "Names"), shared by the Worker, which
 * enforces them, and the web app, which checks them before it sends a request.
 */

/** Longest allowed name in UTF-8 bytes. */
export const MAX_NAME_BYTES = 255;

/** Why a name is rejected; see {@link nameProblem}. */
export type NameProblem =
  "empty" | "dot" | "slash" | "control" | "too_long" | "blank_key";

/**
 * The case-insensitive uniqueness key of a name (ADR 0019): NFC, then
 * `toLowerCase()`, then trailing dots and spaces removed, because Windows
 * ignores them. It may be empty (for example for `"..."`).
 */
export function nameKey(name: string): string {
  return name
    .normalize("NFC")
    .toLowerCase()
    .replace(/[. ]+$/u, "");
}

/**
 * Checks a name after NFC normalisation. Returns `undefined` for a valid
 * name, else the first rule it breaks:
 * - `empty`: no characters;
 * - `dot`: `.` or `..`;
 * - `slash`: contains `/`;
 * - `control`: contains U+0000 to U+001F, U+007F or an unpaired surrogate
 *   (text that has no valid UTF-8 form);
 * - `too_long`: more than {@link MAX_NAME_BYTES} UTF-8 bytes;
 * - `blank_key`: only dots and spaces, so its {@link nameKey} is empty.
 */
export function nameProblem(name: string): NameProblem | undefined {
  const nfc = name.normalize("NFC");
  if (nfc === "") {
    return "empty";
  }
  if (nfc === "." || nfc === "..") {
    return "dot";
  }
  if (nfc.includes("/")) {
    return "slash";
  }
  let bytes = 0;
  for (const char of nfc) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f || (code >= 0xd800 && code <= 0xdfff)) {
      return "control";
    }
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  if (bytes > MAX_NAME_BYTES) {
    return "too_long";
  }
  if (nameKey(nfc) === "") {
    return "blank_key";
  }
  return undefined;
}

/** A person-readable explanation of each {@link NameProblem}. */
export const nameProblemMessages: Record<NameProblem, string> = {
  empty: "Enter a name.",
  dot: "A name cannot be . or ..",
  slash: "A name cannot contain /.",
  control: "A name cannot contain control characters or broken text.",
  too_long: "This name is too long.",
  blank_key: "A name needs more than dots and spaces.",
};
