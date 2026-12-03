// Connects the plain-TypeScript upload queue to React.

import { useSyncExternalStore } from "react";
import { useAppServices } from "../context";
import type { UploadQueueSnapshot } from "./queue";

/**
 * The upload queue's current snapshot; re-renders on every change.
 * @returns The snapshot.
 */
export function useUploadSnapshot(): UploadQueueSnapshot {
  const { uploads } = useAppServices();
  return useSyncExternalStore(
    uploads.subscribe,
    uploads.getSnapshot,
    uploads.getSnapshot,
  );
}
