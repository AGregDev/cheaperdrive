// The trash: what the person deleted, for how much longer it is kept, and
// the ways back and out.

import type { TrashEntry, TrashList } from "@cheaperdrive/api";
import {
  type InfiniteData,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { type JSX, useRef, useState } from "react";
import { useAppServices } from "../context";
import { folderPath } from "../folders/paths";
import { refreshItems, retryListing } from "../folders/queries";
import { formatDate, formatSize } from "../format";
import { useRouteFocus, whenFocusIsLost } from "../routeFocus";
import { TRASH_PATH } from "../settings/paths";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { fileIconFor } from "../ui/FileTable";
import { FolderTabs } from "../ui/FolderTabs";
import { Icon } from "../ui/Icon";
import { Sheet } from "../ui/Sheet";
import { showToast } from "../ui/Toast";
import { TRASH_QUERY_KEY } from "./queries";
import "../folders/FolderView.css";
import "../shares/SharedLinksView.css";
import "./TrashView.css";

/** The page's heading. */
export const TRASH_HEADING = "Trash";
/** Shown when there is nothing in the trash. */
export const EMPTY_TRASH_MESSAGE = "The trash is empty.";
/** Shown when deleting for good failed. */
export const DELETE_FAILED_MESSAGE = "Nothing was deleted. Try again.";

/** What the dialog asks about: one item, or everything up to a time. */
type Deletion =
  | { readonly kind: "item"; readonly entry: TrashEntry }
  | { readonly kind: "all"; readonly trashedUpTo: number };

/** `/trash`. */
export function TrashView(): JSX.Element {
  const { api, me } = useAppServices();
  const queryClient = useQueryClient();
  const headingRef = useRef<HTMLHeadingElement>(null);
  useRouteFocus("trash", TRASH_HEADING, headingRef);
  const focusHeading = (): void => {
    headingRef.current?.focus();
  };
  const [deletion, setDeletion] = useState<Deletion | null>(null);
  const [isAsking, setIsAsking] = useState(false);

  const trash = useInfiniteQuery<
    TrashList,
    Error,
    InfiniteData<TrashList, string | null>,
    typeof TRASH_QUERY_KEY,
    string | null
  >({
    queryKey: TRASH_QUERY_KEY,
    queryFn: ({ pageParam, signal }) => api.listTrash(pageParam, signal),
    initialPageParam: null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    retry: retryListing,
  });
  const restore = useMutation({
    mutationFn: async (entry: TrashEntry) => {
      const { results } = await api.restoreItems([entry]);
      await refreshItems(queryClient);
      return results[0];
    },
    onSuccess: (result, entry) => {
      showToast(
        result?.outcome === "done"
          ? restoredText(entry, result)
          : `${entry.name} could not be restored.`,
      );
      whenFocusIsLost(focusHeading);
    },
    onError: (_, entry) => {
      showToast(`${entry.name} could not be restored. Try again.`);
    },
  });
  const remove = useMutation({
    mutationFn: async (what: Deletion) => {
      let text = "The trash was emptied.";
      if (what.kind === "item") {
        const { results } = await api.deleteItems([what.entry]);
        // Somebody restored or deleted it meanwhile, maybe on another device.
        text =
          results[0]?.outcome === "done"
            ? `${what.entry.name} deleted.`
            : `${what.entry.name} is no longer in the trash.`;
      } else {
        await api.emptyTrash({ trashedUpTo: what.trashedUpTo });
      }
      await refreshItems(queryClient);
      return text;
    },
    onSuccess: (text) => {
      setIsAsking(false);
      showToast(text);
    },
  });
  const ask = (what: Deletion): void => {
    remove.reset();
    setDeletion(what);
    setIsAsking(true);
  };

  const pages = trash.data?.pages ?? [];
  const entries = pages.flatMap((page) => page.items);
  const [newest] = entries;
  return (
    <>
      <FolderTabs
        path={[
          {
            id: me.homeFolder.id,
            name: me.homeFolder.name,
            href: folderPath(me.homeFolder.id),
          },
          { id: "trash", name: TRASH_HEADING, href: TRASH_PATH },
        ]}
      />
      <Sheet className="shared-links">
        <div className="folder-view__head">
          <h1 ref={headingRef} tabIndex={-1} className="folder-view__title">
            {TRASH_HEADING}
          </h1>
          {newest !== undefined && (
            <div className="folder-view__toolbar">
              <Button
                variant="danger"
                onPress={() => {
                  ask({ kind: "all", trashedUpTo: newest.trashedAt });
                }}
              >
                Empty trash
              </Button>
            </div>
          )}
        </div>
        <div className="shared-links__body">
          {pages[0] === undefined ? (
            trash.isError ? (
              <>
                <p role="alert">The trash could not be loaded.</p>
                <div>
                  <Button
                    isPending={trash.isFetching}
                    onPress={() => {
                      void trash.refetch();
                    }}
                  >
                    Try again
                  </Button>
                </div>
              </>
            ) : (
              <p role="status">Loading the trash…</p>
            )
          ) : (
            <p>{trashIntro(entries.length === 0, pages[0].trashDays)}</p>
          )}
          {entries.length > 0 && (
            <ul className="shared-links__list">
              {entries.map((entry) => (
                <li key={entry.id} className="shared-links__item trash-item">
                  <Icon icon={fileIconFor(entry.kind, entry.name)} />
                  <div className="shared-links__text">
                    <p className="shared-links__name">{entry.name}</p>
                    <p className="shared-links__detail">{trashDetail(entry)}</p>
                  </div>
                  <div className="trash-item__actions">
                    <Button
                      size="small"
                      isPending={
                        restore.isPending && restore.variables.id === entry.id
                      }
                      onPress={() => {
                        if (!restore.isPending) restore.mutate(entry);
                      }}
                    >
                      Restore
                      <span className="cd-visually-hidden"> {entry.name}</span>
                    </Button>
                    <Button
                      size="small"
                      variant="quiet"
                      onPress={() => {
                        ask({ kind: "item", entry });
                      }}
                    >
                      Delete
                      <span className="cd-visually-hidden">
                        {" "}
                        {entry.name} for good
                      </span>
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {trash.hasNextPage && (
            <div>
              <Button
                isPending={trash.isFetchingNextPage}
                onPress={() => {
                  void trash.fetchNextPage();
                }}
              >
                Load more
              </Button>
            </div>
          )}
        </div>
      </Sheet>
      <Dialog
        role="alertdialog"
        title={
          deletion?.kind === "item"
            ? `Delete ${deletion.entry.name} for good?`
            : "Empty the trash?"
        }
        isDismissable={false}
        isKeyboardDismissable
        isOpen={isAsking}
        onOpenChange={setIsAsking}
        onFocusLost={focusHeading}
        actions={({ close }) => (
          <>
            <Button onPress={close}>Cancel</Button>
            <Button
              variant="danger"
              isPending={remove.isPending}
              onPress={() => {
                if (deletion !== null && !remove.isPending) {
                  remove.mutate(deletion);
                }
              }}
            >
              {deletion?.kind === "item" ? "Delete for good" : "Empty trash"}
            </Button>
          </>
        )}
      >
        <p>{deletionWarning(deletion)}</p>
        {remove.isError && <p role="alert">{DELETE_FAILED_MESSAGE}</p>}
      </Dialog>
    </>
  );
}

/**
 * The line under the heading.
 * @param isEmpty Nothing is in the trash.
 * @param days How long things stay in it.
 * @returns One or two sentences.
 */
function trashIntro(isEmpty: boolean, days: number): string {
  const rule = `Things you move to the trash stay here for ${String(days)} days. Then they are deleted for good.`;
  return isEmpty ? `${EMPTY_TRASH_MESSAGE} ${rule}` : rule;
}

/**
 * What the dialog warns about.
 * @param deletion What is about to go, or null while the dialog is closed.
 * @returns The warning.
 */
function deletionWarning(deletion: Deletion | null): string {
  if (deletion?.kind === "item") {
    return deletion.entry.kind === "folder"
      ? "Everything in the folder goes with it. Nobody can bring it back."
      : "Nobody can bring it back.";
  }
  return "Everything in your trash is deleted for good. Nobody can bring it back.";
}

/**
 * The line under an item's name.
 * @param entry The item.
 * @param locale For tests: the locale of sizes and dates.
 * @param timeZone For tests: the time zone.
 * @returns For example "Folder, restores to Alice. Deleted for good after Jan 5, 2027."
 */
export function trashDetail(
  entry: TrashEntry,
  locale?: string,
  timeZone?: string,
): string {
  const what = entry.size === null ? "Folder" : formatSize(entry.size, locale);
  const end = formatDate(entry.deleteAfter, locale, timeZone);
  return `${what}, restores to ${entry.restoreTo.name}. Deleted for good after ${end}.`;
}

/**
 * Says where a restored item is now.
 * @param entry The item as it was in the trash.
 * @param now Its name and folder after the restore.
 * @returns One sentence.
 */
export function restoredText(
  entry: TrashEntry,
  now: { name?: string | undefined; folderId?: string | undefined },
): string {
  const place =
    now.folderId === entry.restoreTo.id ? ` to ${entry.restoreTo.name}` : "";
  const name =
    now.name === undefined || now.name === entry.name ? "" : ` as ${now.name}`;
  return `${entry.name} restored${place}${name}.`;
}
