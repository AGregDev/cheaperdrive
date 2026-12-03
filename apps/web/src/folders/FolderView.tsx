// The folder view: breadcrumbs, the toolbar, and the listing as a table.

import type { FileEntry, FolderEntry, FolderListing } from "@cheaperdrive/api";
import { type JSX, type RefObject, useRef, useState } from "react";
import {
  Breadcrumb,
  Breadcrumbs,
  Button,
  DropZone,
  type DropZoneProps,
  FileTrigger,
  isDirectoryDropItem,
  isFileDropItem,
  Link,
  Toolbar,
} from "react-aria-components";
import { rawFileUrl } from "../api/client";
import { useAppServices } from "../context";
import { formatDateTime, formatSize } from "../format";
import { useRouteFocus } from "../routeFocus";
import { dropStatusText, readDroppedFiles } from "./drop";
import { NewFolderDialog } from "./NewFolderDialog";
import { NOT_FOUND_HEADING, NotFoundView } from "./NotFoundView";
import { folderPath } from "./paths";
import { isFolderNotFound, useFolderListing } from "./queries";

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
      <>
        <h1 ref={headingRef} tabIndex={-1}>
          {NOT_LOADED_HEADING}
        </h1>
        <p>
          cheaperdrive could not load this folder. Your connection may have
          dropped, or the service had a problem.
        </p>
        <Button
          onPress={() => {
            void listing.refetch();
          }}
        >
          Try again
        </Button>
      </>
    );
  }
  if (firstPage === undefined) {
    return (
      <>
        <h1 ref={headingRef} tabIndex={-1}>
          Opening folder
        </h1>
        <p role="status">Loading the folder…</p>
      </>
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

/** The loaded folder: breadcrumbs, heading, toolbar and listing. */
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
  const tbodyRef = useRef<HTMLTableSectionElement>(null);
  const folder = listing.folder;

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

  const onLoadMore = async (): Promise<void> => {
    const before = tbodyRef.current?.querySelectorAll("tr").length ?? 0;
    await loadMore();
    // Keep the place: focus the first new row's link, since the button may
    // be gone now.
    const row = tbodyRef.current?.querySelectorAll("tr").item(before);
    row?.querySelector("a")?.focus();
  };

  const isEmpty = folders.length === 0 && files.length === 0 && !hasMore;

  return (
    <>
      <nav aria-label="Breadcrumbs">
        <Breadcrumbs className="breadcrumbs">
          {listing.breadcrumbs.map((crumb) => (
            <Breadcrumb key={crumb.id}>
              <Link href={folderPath(crumb.id)}>{crumb.name}</Link>
            </Breadcrumb>
          ))}
        </Breadcrumbs>
      </nav>
      <h1 ref={headingRef} tabIndex={-1}>
        {folder.name}
      </h1>
      <Toolbar aria-label="Folder actions" className="toolbar">
        <NewFolderDialog parentId={folder.id} />
        <FileTrigger
          allowsMultiple
          onSelect={(list) => {
            if (list !== null) upload(Array.from(list));
          }}
        >
          <Button>Upload files</Button>
        </FileTrigger>
      </Toolbar>
      <p role="status" className="drop-message">
        {dropMessage}
      </p>
      <DropZone
        className="drop-zone"
        aria-label={`Drop or paste files to upload them to ${folder.name}`}
        onDrop={(event) => {
          void onDrop(event);
        }}
      >
        {isEmpty ? (
          <div className="empty-state">
            <p>{EMPTY_FOLDER_MESSAGE}</p>
            <p>
              Use Upload files to add files, or New folder to make a folder. You
              can also drop files here.
            </p>
          </div>
        ) : (
          <table className="listing">
            {/* The h1 above names the folder; the caption is for screen
                readers, which announce it as the table's name. */}
            <caption className="visually-hidden">{`Contents of ${folder.name}`}</caption>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col" className="numeric">
                  Size
                </th>
                <th scope="col">Modified</th>
                <th scope="col">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody ref={tbodyRef}>
              {folders.map((entry) => (
                <tr key={entry.id}>
                  <th scope="row">
                    <Link href={folderPath(entry.id)}>{entry.name}</Link>
                  </th>
                  <td className="numeric">Folder</td>
                  <td>
                    <DateCell ms={entry.updatedAt} />
                  </td>
                  <td />
                </tr>
              ))}
              {files.map((entry) => (
                <tr key={entry.id}>
                  <th scope="row">
                    <span className="file-name">{entry.name}</span>
                  </th>
                  <td className="numeric">{formatSize(entry.size)}</td>
                  <td>
                    <DateCell ms={entry.updatedAt} />
                  </td>
                  <td className="row-actions">
                    <a href={rawFileUrl(entry.id)} download>
                      Download
                      <span className="visually-hidden"> {entry.name}</span>
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </DropZone>
      {hasMore && (
        <Button
          className="load-more"
          isPending={isLoadingMore}
          onPress={() => {
            void onLoadMore();
          }}
        >
          Load more
        </Button>
      )}
    </>
  );
}

/** A `<time>` element for a Unix time in milliseconds. */
function DateCell({ ms }: { ms: number }): JSX.Element {
  return (
    <time dateTime={new Date(ms).toISOString()}>{formatDateTime(ms)}</time>
  );
}
