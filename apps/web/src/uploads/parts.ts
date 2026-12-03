// Which bytes of a file go in which part of an upload session.

import type { UploadSession } from "@cheaperdrive/api";

/** One part of an upload: its number and the byte range `[start, end)`. */
export interface PartRange {
  /** From 1 to the session's `partCount`. */
  partNumber: number;
  /** First byte, included. */
  start: number;
  /** Last byte, excluded. */
  end: number;
}

/** Thrown when a session's part layout does not fit the file. */
export class PartPlanError extends Error {
  /** @param message What does not fit. */
  constructor(message: string) {
    super(message);
    this.name = "PartPlanError";
  }
}

/**
 * Splits a file into the parts the server asked for: every part is
 * `partSize` bytes except the last, which holds the rest. An empty file has
 * no parts.
 * @param size The file size in bytes.
 * @param partSize The session's part size.
 * @param partCount The session's part count.
 * @returns The parts in order.
 * @throws {PartPlanError} When `partCount` does not match `size` and `partSize`.
 */
export function planParts(
  size: number,
  partSize: number,
  partCount: number,
): PartRange[] {
  const expected = size === 0 ? 0 : Math.ceil(size / partSize);
  if (partSize <= 0 || partCount !== expected) {
    throw new PartPlanError("The upload session does not match the file.");
  }
  const parts: PartRange[] = [];
  for (let partNumber = 1; partNumber <= partCount; partNumber++) {
    const start = (partNumber - 1) * partSize;
    parts.push({ partNumber, start, end: Math.min(start + partSize, size) });
  }
  return parts;
}

/**
 * The parts still to send: those the session has not stored with the right
 * size.
 * @param session An upload session, as returned by create or get.
 * @returns The parts to send, in order.
 */
export function missingParts(session: UploadSession): PartRange[] {
  const stored = new Map(session.parts.map((p) => [p.partNumber, p.size]));
  return planParts(session.size, session.partSize, session.partCount).filter(
    (part) => stored.get(part.partNumber) !== part.end - part.start,
  );
}

/**
 * The bytes the session has already stored, for the progress bar.
 * @param session An upload session.
 * @returns The sum of stored part sizes.
 */
export function storedBytes(session: UploadSession): number {
  return session.parts.reduce((sum, part) => sum + part.size, 0);
}
