// TanStack Query keys and hooks for folder listings.

import type { FolderListing } from "@cheaperdrive/api";
import {
  type InfiniteData,
  type QueryClient,
  useInfiniteQuery,
  type UseInfiniteQueryResult,
} from "@tanstack/react-query";
import { ApiError } from "../api/client";
import { useAppServices } from "../context";
import { SHARES_QUERY_KEY } from "../shares/queries";
import { TRASH_QUERY_KEY } from "../trash/queries";

/**
 * The query key of a folder's listing, for every page of it.
 * @param folderId The folder.
 * @returns The key.
 */
export function folderQueryKey(folderId: string): readonly string[] {
  return ["folder", folderId];
}

/**
 * Whether an error from `GET /api/folders/{id}` means "no such folder for
 * you": 404, or 400 for an id that is not a UUID.
 * @param error The query error.
 * @returns True for "Folder not found".
 */
export function isFolderNotFound(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.status === 404 || error.code === "invalid_request")
  );
}

/**
 * Whether to retry a failed listing request: only network failures and 5xx,
 * at most twice.
 * @param failureCount Failures so far.
 * @param error The last error.
 * @returns True to try again.
 */
export function retryListing(failureCount: number, error: unknown): boolean {
  if (failureCount >= 2) return false;
  return (
    error instanceof ApiError &&
    (error.failure === "network" || error.status >= 500)
  );
}

/**
 * Loads a folder's listing page by page.
 * @param folderId The folder.
 * @returns The infinite query; `fetchNextPage` loads the next 500 entries.
 */
export function useFolderListing(
  folderId: string,
): UseInfiniteQueryResult<InfiniteData<FolderListing, string | null>> {
  const { api } = useAppServices();
  return useInfiniteQuery<
    FolderListing,
    Error,
    InfiniteData<FolderListing, string | null>,
    readonly string[],
    string | null
  >({
    queryKey: folderQueryKey(folderId),
    queryFn: ({ pageParam, signal }) =>
      api.getFolder(folderId, pageParam, signal),
    initialPageParam: null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    retry: retryListing,
  });
}

/**
 * Marks a folder's listing as stale, so it loads again.
 * @param queryClient The app's query client.
 * @param folderId The folder that changed.
 * @returns A promise that settles after the refetch.
 */
export function refreshFolder(
  queryClient: QueryClient,
  folderId: string,
): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: folderQueryKey(folderId) });
}

/**
 * Marks every listing as stale after items were renamed, moved, trashed or
 * restored: an item can show in two folders' listings, in the path of others,
 * in the trash and among the share links.
 * @param queryClient The app's query client.
 * @returns A promise that settles once the lists on screen are loaded again.
 */
export async function refreshItems(queryClient: QueryClient): Promise<void> {
  await Promise.all(
    [["folder"], SHARES_QUERY_KEY, TRASH_QUERY_KEY].map((queryKey) =>
      queryClient.invalidateQueries({ queryKey }),
    ),
  );
}
