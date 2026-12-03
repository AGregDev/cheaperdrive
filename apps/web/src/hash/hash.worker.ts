// Module Web Worker that hashes one blob off the main thread. Start it
// through hashFile (hashFile.ts), which parses what this worker posts.

// First: no zod schema may be built before this sets `jitless`.
import "../zodConfig";
import { hashBlob, loadBlake3 } from "./blake3";
import { type HashWorkerMessage, hashRequestSchema } from "./messages";

/**
 * Posts a message to the page that started this worker.
 * @param message The message to send.
 */
function post(message: HashWorkerMessage): void {
  self.postMessage(message);
}

/**
 * Hashes the requested blob and posts progress, then the digest or an error.
 * @param data The raw message data from the page.
 */
async function handle(data: unknown): Promise<void> {
  const request = hashRequestSchema.safeParse(data);
  if (!request.success) {
    post({ type: "error", message: "The hash worker got an invalid request." });
    return;
  }
  try {
    await loadBlake3();
    const hex = await hashBlob(request.data.blob, {
      onProgress: (bytesHashed) => {
        post({ type: "progress", bytesHashed });
      },
    });
    post({ type: "done", hex });
  } catch (error) {
    post({
      type: "error",
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

self.addEventListener("message", (event: MessageEvent) => {
  void handle(event.data);
});
