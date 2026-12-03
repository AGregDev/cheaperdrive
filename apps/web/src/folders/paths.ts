// App paths. The app never uses paths under /api/ or /s/: the Worker owns them.

/**
 * The app path of a folder view.
 * @param folderId The folder.
 * @returns For example `/folders/0193…`.
 */
export function folderPath(folderId: string): string {
  return `/folders/${encodeURIComponent(folderId)}`;
}
