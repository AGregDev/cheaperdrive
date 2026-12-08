// The folder view: the path as folder tabs standing on the folder's sheet,
// and on the sheet the folder's name, its actions and its contents.

import type { FileEntry, FolderEntry, FolderListing } from "@cheaperdrive/api";
import { Download } from "lucide-react";
import {
  type JSX,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { isDirectoryDropItem, isFileDropItem } from "react-aria-components";
import { rawFileUrl } from "../api/client";
import { useAppServices } from "../context";
import { EmptyFolderFigure } from "../hairline/EmptyFolderFigure";
import { useRouteFocus } from "../routeFocus";
import { ScreenActions, ScreenSheet } from "../screens";
import { Button } from "../ui/Button";
import { DropZone, type DropZoneProps } from "../ui/DropZone";
import { EmptyState } from "../ui/EmptyState";
import { FileTable, type FileTableRow } from "../ui/FileTable";
import { type FolderCrumb, FolderTabs } from "../ui/FolderTabs";
import { Icon } from "../ui/Icon";
import { Link } from "../ui/Link";
import { Sheet } from "../ui/Sheet";
import { tintFor } from "../ui/tint";
import { UploadButton } from "../ui/UploadButton";
import { dropStatusText, readDroppedFiles } from "./drop";
import { NewFolderDialog } from "./NewFolderDialog";
import { NOT_FOUND_HEADING, NotFoundView } from "./NotFoundView";
import { folderPath } from "./paths";
import { isFolderNotFound, useFolderListing } from "./queries";
import "./FolderView.css";

/** The empty-state sentence. */
export const EMPTY_FOLDER_MESSAGE = "This folder is empty.";

// The drop messages live in drop.ts with the code that reads a drop.
export { DROPPED_FOLDERS_MESSAGE, UNREADABLE_DROP_MESSAGE } from "./drop";

/** What React Aria passes to a drop zone's `onDrop`. */
type DropEvent = Parameters<NonNullable<DropZoneProps["onDrop"]>>[0];

/** The heading when a folder failed to load for a reason other than 404. */
export const NOT_LOADED_HEADING = "Folder not loaded";

/** Props of {@link FolderView}. */
export interface FolderViewProps {
  /** The folder to show. */
  folderId: string;
}

/** Shows one folder, or "Folder not found" when the API answers 404. */
export function FolderView({ folderId }: FolderViewProps): JSX.Element {
  const listing = useFolderListing(folderId);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const firstPage = listing.data?.pages[0];
  const notFound = listing.isError && isFolderNotFound(listing.error);
  let title: string | null = null;
  if (notFound) title = NOT_FOUND_HEADING;
  else if (listing.isError) title = NOT_LOADED_HEADING;
  else if (firstPage !== undefined) title = firstPage.folder.name;
  useRouteFocus(`folder:${folderId}`, title, headingRef);

  if (notFound) {
    return <NotFoundView headingRef={headingRef} />;
  }
  if (listing.isError) {
    return (
      <ScreenSheet heading={NOT_LOADED_HEADING} headingRef={headingRef}>
        <p>
          cheaperdrive could not load this folder. Your connection may have
          dropped, or the service had a problem.
        </p>
        <ScreenActions>
          <Button
            variant="primary"
            isPending={listing.isFetching}
            onPress={() => {
              void listing.refetch();
            }}
          >
            Try again
          </Button>
        </ScreenActions>
      </ScreenSheet>
    );
  }
  if (firstPage === undefined) {
    return (
      <ScreenSheet heading="Opening folder" headingRef={headingRef}>
        <p role="status">Loading the folder…</p>
      </ScreenSheet>
    );
  }

  const pages = listing.data?.pages ?? [];
  return (
    <FolderContents
      listing={firstPage}
      folders={pages.flatMap((page) => page.folders)}
      files={pages.flatMap((page) => page.files)}
      hasMore={listing.hasNextPage}
      isLoadingMore={listing.isFetchingNextPage}
      loadMore={() => listing.fetchNextPage()}
      headingRef={headingRef}
    />
  );
}

/** Props of {@link FolderContents}. */
interface FolderContentsProps {
  /** The first page, for the name and breadcrumbs. */
  listing: FolderListing;
  folders: FolderEntry[];
  files: FileEntry[];
  hasMore: boolean;
  isLoadingMore: boolean;
  loadMore: () => Promise<unknown>;
  headingRef: RefObject<HTMLHeadingElement | null>;
}

/**
 * The listing's rows: folders first, each with its tab tint, then files.
 * @param folders The sub-folders, in the API's order.
 * @param files The files, in the API's order.
 * @returns The rows for {@link FileTable}.
 */
function listingRows(
  folders: readonly FolderEntry[],
  files: readonly FileEntry[],
): FileTableRow[] {
  return [
    ...folders.map((entry): FileTableRow => ({
      id: entry.id,
      kind: "folder",
      name: entry.name,
      href: folderPath(entry.id),
      modifiedAt: entry.updatedAt,
      tint: tintFor(entry.id),
    })),
    ...files.map((entry): FileTableRow => ({
      id: entry.id,
      kind: "file",
      name: entry.name,
      size: entry.size,
      modifiedAt: entry.updatedAt,
    })),
  ];
}

/** The loaded folder: tabs, then the sheet with heading, actions and listing. */
function FolderContents({
  listing,
  folders,
  files,
  hasMore,
  isLoadingMore,
  loadMore,
  headingRef,
}: FolderContentsProps): JSX.Element {
  const { uploads } = useAppServices();
  const [dropMessage, setDropMessage] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const folder = listing.folder;
  const path = listing.breadcrumbs.map((crumb): FolderCrumb => ({
    id: crumb.id,
    name: crumb.name,
    href: folderPath(crumb.id),
  }));

  const upload = (selected: File[]): void => {
    uploads.add(selected, folder.id);
  };

  const onDrop = async (event: DropEvent): Promise<void> => {
    const fileItems = event.items.filter(isFileDropItem);
    const skippedFolders = event.items.some(isDirectoryDropItem);
    setDropMessage(dropStatusText(skippedFolders, 0));
    // Never rejects: unreadable items are counted, the rest uploaded.
    const { files: dropped, unreadable } = await readDroppedFiles(fileItems);
    setDropMessage(dropStatusText(skippedFolders, unreadable));
    upload(dropped);
  };

  // Load more keeps the place: once the next page's rows are on the page,
  // focus moves to the first new row's link, since the button may be gone.
  // `loadMore` settles before React renders the rows, so an effect does it.
  const focusRowAt = useRef<number | null>(null);
  const rowCount = folders.length + files.length;
  useEffect(() => {
    const index = focusRowAt.current;
    if (index === null || isLoadingMore) return;
    focusRowAt.current = null;
    const row = listRef.current?.querySelectorAll("tbody tr").item(index);
    row?.querySelector("a")?.focus();
  }, [isLoadingMore, rowCount]);

  const onLoadMore = (): void => {
    // The table has one row per entry.
    focusRowAt.current = rowCount;
    void loadMore();
  };

  const isEmpty = rowCount === 0 && !hasMore;

  // Uploading with the empty state's Upload files replaces the empty state
  // with the table once the first file is stored, and focus inside it would
  // fall to <body>. It goes to the toolbar's Upload files instead.
  const toolbarRef = useRef<HTMLDivElement>(null);
  const focusInEmpty = useRef(false);
  // A focusout with no new target (the file picker taking the window's
  // focus, or the empty state leaving the page) keeps the mark.
  const watchEmptyFocus = useCallback((node: HTMLDivElement) => {
    const onFocusIn = (): void => {
      focusInEmpty.current = true;
    };
    const onFocusOut = (event: FocusEvent): void => {
      if (event.relatedTarget !== null) focusInEmpty.current = false;
    };
    node.addEventListener("focusin", onFocusIn);
    node.addEventListener("focusout", onFocusOut);
    return () => {
      node.removeEventListener("focusin", onFocusIn);
      node.removeEventListener("focusout", onFocusOut);
    };
  }, []);
  useEffect(() => {
    if (isEmpty || !focusInEmpty.current) return;
    focusInEmpty.current = false;
    if (focusIsLost()) toolbarRef.current?.querySelector("button")?.focus();
  }, [isEmpty]);

  return (
    <>
      <FolderTabs path={path} />
      <Sheet className="folder-view">
        <div className="folder-view__head">
          <h1 ref={headingRef} tabIndex={-1} className="folder-view__title">
            {folder.name}
          </h1>
          <div
            ref={toolbarRef}
            role="group"
            aria-label="Folder actions"
            className="folder-view__toolbar"
          >
            <UploadButton onSelect={upload} />
            <NewFolderDialog parentId={folder.id} />
          </div>
        </div>
        {!isEmpty && (
          <p className="folder-view__hint">
            {`Drop files here to upload them to ${folder.name}.`}
          </p>
        )}
        <p role="status" className="folder-view__status">
          {dropMessage}
        </p>
        <DropZone
          label={`Drop or paste files to upload them to ${folder.name}`}
          dropHint={`Drop to upload to ${folder.name}`}
          onDrop={(event) => {
            void onDrop(event);
          }}
        >
          {isEmpty ? (
            <div ref={watchEmptyFocus}>
              {/* Secondary: the green Upload files beside the name stays
                  the view's one primary action. */}
              <EmptyState
                heading={EMPTY_FOLDER_MESSAGE}
                action={<UploadButton variant="secondary" onSelect={upload} />}
                figure={<EmptyFolderFigure />}
              >
                Use Upload files to add files, or New folder to make a folder.
                You can also drop files here.
              </EmptyState>
            </div>
          ) : (
            <div ref={listRef}>
              <FileTable
                caption={`Contents of ${folder.name}`}
                rows={listingRows(folders, files)}
                renderActions={(row) =>
                  row.kind === "file" ? (
                    <DownloadLink fileId={row.id} name={row.name} />
                  ) : null
                }
              />
            </div>
          )}
        </DropZone>
        {hasMore && (
          <div className="folder-view__more">
            <Button isPending={isLoadingMore} onPress={onLoadMore}>
              Load more
            </Button>
          </div>
        )}
      </Sheet>
    </>
  );
}

/**
 * Whether keyboard focus is lost: on `<body>`, or on an element that has
 * left the page.
 * @returns True when nothing in the page has focus.
 */
function focusIsLost(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body || !active.isConnected;
}

/** Props of {@link DownloadLink}. */
interface DownloadLinkProps {
  /** The file to download. */
  fileId: string;
  /** Its name, which completes the link's accessible name. */
  name: string;
}

/**
 * A file's Download link, named "Download {name}". Phones show only the
 * icon; the word "Download" stays in the name.
 */
function DownloadLink({ fileId, name }: DownloadLinkProps): JSX.Element {
  return (
    // `download` also keeps React Aria's router from handling the link.
    <Link href={rawFileUrl(fileId)} download className="folder-view__download">
      <Icon icon={Download} />
      <span className="folder-view__download-text">Download</span>
      <span className="cd-visually-hidden"> {name}</span>
    </Link>
  );
}
