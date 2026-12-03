/**
 * UUIDv7 identifiers (RFC 9562, ADR 0019): a 48-bit Unix millisecond
 * timestamp, version 7, variant `10`, and 74 random bits from
 * `crypto.getRandomValues`. Output is lower-case canonical text.
 */

const MAX_TIMESTAMP = 2 ** 48 - 1;

/**
 * Returns a new lower-case UUIDv7. `now` (Unix milliseconds) is only for
 * tests; it must be an integer between 0 and 2^48 - 1.
 */
export function uuidv7(now: number = Date.now()): string {
  if (!Number.isInteger(now) || now < 0 || now > MAX_TIMESTAMP) {
    throw new RangeError("uuidv7: timestamp out of range");
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  // Bytes 0-5: the timestamp, big-endian. Division keeps all 48 bits exact.
  let rest = now;
  for (let index = 5; index >= 0; index -= 1) {
    bytes[index] = rest % 256;
    rest = Math.floor(rest / 256);
  }
  // Byte 6: version 7 in the high nibble. Byte 8: variant 0b10.
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"));
  return [
    hex.slice(0, 4).join(""),
    hex.slice(4, 6).join(""),
    hex.slice(6, 8).join(""),
    hex.slice(8, 10).join(""),
    hex.slice(10, 16).join(""),
  ].join("-");
}

/** Reads the millisecond timestamp back out of a UUIDv7 (for tests and debugging). */
export function uuidv7Timestamp(id: string): number {
  return Number.parseInt(id.replaceAll("-", "").slice(0, 12), 16);
}
