// Messages between hashFile (main thread) and hash.worker.ts. Both sides
// parse what they receive with these schemas.

import { z } from "zod";

/** Main thread to worker: hash this blob. */
export const hashRequestSchema = z.object({
  type: z.literal("hash"),
  blob: z.instanceof(Blob),
});

/** A request to the hash worker. */
export type HashRequest = z.infer<typeof hashRequestSchema>;

/** Worker to main thread: progress, the digest, or an error. */
export const hashWorkerMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("progress"),
    bytesHashed: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal("done"),
    hex: z.string().regex(/^[0-9a-f]{64}$/),
  }),
  z.object({ type: z.literal("error"), message: z.string() }),
]);

/** A message from the hash worker. */
export type HashWorkerMessage = z.infer<typeof hashWorkerMessageSchema>;
