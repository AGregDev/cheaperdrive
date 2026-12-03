// Reading the files of a drop on the folder view, and what to tell people
// about the items that were left out.

/** Shown when a drop held only folders. */
export const DROPPED_FOLDERS_MESSAGE =
  "Folders cannot be uploaded yet, so they were left out. Drop files instead.";

/** Shown when some dropped files could not be read, and were left out. */
export const UNREADABLE_DROP_MESSAGE =
  "Some dropped items could not be read and were left out.";

/** A dropped file item: React Aria's `FileDropItem` has this method. */
export interface ReadableDropItem {
  /** Reads the dropped file. */
  getFile(): Promise<File>;
}

/** What {@link readDroppedFiles} could read. */
export interface DroppedFiles {
  /** The files that were read, in drop order. */
  readonly files: File[];
  /** How many items could not be read. */
  readonly unreadable: number;
}

/**
 * Reads every dropped file. One unreadable item does not stop the others:
 * the files that could be read are returned, and the rest counted.
 * @param items The dropped file items.
 * @returns The files read and the number of items that failed. Never rejects.
 */
export async function readDroppedFiles(
  items: readonly ReadableDropItem[],
): Promise<DroppedFiles> {
  // `then` also turns an error thrown at once by `getFile` into a rejection.
  const results = await Promise.allSettled(
    items.map((item) => Promise.resolve().then(() => item.getFile())),
  );
  const files: File[] = [];
  let unreadable = 0;
  for (const result of results) {
    if (result.status === "fulfilled") files.push(result.value);
    else unreadable++;
  }
  return { files, unreadable };
}

/**
 * The status message after a drop.
 * @param skippedFolders Whether the drop held folders.
 * @param unreadable How many dropped files could not be read.
 * @returns The sentences to show, or an empty string when all went in.
 */
export function dropStatusText(
  skippedFolders: boolean,
  unreadable: number,
): string {
  const parts: string[] = [];
  if (skippedFolders) parts.push(DROPPED_FOLDERS_MESSAGE);
  if (unreadable > 0) parts.push(UNREADABLE_DROP_MESSAGE);
  return parts.join(" ");
}
