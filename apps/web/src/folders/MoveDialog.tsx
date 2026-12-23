// The dialog that moves files and folders: a folder picker, then a question
// when names are taken in the new folder.

import type { FolderListing, ItemRef, ItemResult } from "@cheaperdrive/api";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CircleExclamationPoint, CornerLeftUp, Folder } from "lucide-react";
import { type JSX, type ReactNode, useEffect, useRef, useState } from "react";
import { useAppServices } from "../context";
import { Button } from "../ui/Button";
import { Dialog, DialogActions } from "../ui/Dialog";
import { Icon } from "../ui/Icon";
import { showToast } from "../ui/Toast";
import { countItems, describeItems, doneItems, type NamedItem } from "./items";
import { refreshItems, useFolderListing } from "./queries";
import "./MoveDialog.css";
import "./NewFolderDialog.css";

/** Shown when the request to move failed. */
export const MOVE_FAILED_MESSAGE = "Nothing was moved. Try again.";
/** Shown when the picker could not load a folder. */
export const PICKER_FAILED_MESSAGE = "This folder could not be loaded.";
/** At most this many taken names are listed. */
const MAX_LISTED_NAMES = 5;

/** Props of {@link MoveDialog}. */
export interface MoveDialogProps {
  /** What to move, at least one item. */
  items: readonly NamedItem[];
  /** The folder the items are in, where the picker starts. */
  fromFolderId: string;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  /** See {@link Dialog}. */
  onFocusLost?: (() => void) | undefined;
}

/** Asks where to move items, and moves them. */
export function MoveDialog({
  items,
  fromFolderId,
  isOpen,
  onOpenChange,
  onFocusLost,
}: MoveDialogProps): JSX.Element {
  return (
    <Dialog
      title={`Move ${describeItems(items)}`}
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      onFocusLost={onFocusLost}
    >
      {({ close }) => (
        <MoveSteps items={items} fromFolderId={fromFolderId} onDone={close} />
      )}
    </Dialog>
  );
}

/** Where the items go. */
type Target = Pick<FolderListing["folder"], "id" | "name">;

/** Names that are taken in the chosen folder. */
interface Conflict {
  readonly target: Target;
  readonly items: readonly NamedItem[];
  /** How many of the others moved. */
  readonly movedCount: number;
}

/** One request to move. */
interface Move {
  readonly target: Target;
  readonly items: readonly NamedItem[];
  readonly onConflict: "fail" | "rename";
  /** How many items moved in the request before this one. */
  readonly movedBefore: number;
}

/** Props of {@link MoveSteps}. */
interface MoveStepsProps {
  items: readonly NamedItem[];
  fromFolderId: string;
  onDone: () => void;
}

/** The picker, or the question about taken names. */
function MoveSteps({
  items,
  fromFolderId,
  onDone,
}: MoveStepsProps): JSX.Element {
  const { api } = useAppServices();
  const queryClient = useQueryClient();
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const move = useMutation({
    mutationFn: async ({ target, items: moving, onConflict }: Move) => {
      const { results } = await api.moveItems({
        items: moving.map(({ kind, id }) => ({ kind, id })),
        folderId: target.id,
        onConflict,
      });
      await refreshItems(queryClient);
      return results;
    },
    onSuccess: (results, { target, items: moving, movedBefore }) => {
      const moved = doneItems(moving, results);
      const taken = withOutcome(moving, results, "name_conflict");
      const failed = moving.length - moved.length - taken.length;
      if (failed > 0) showToast(`${countItems(failed)} could not be moved.`);
      const movedCount = movedBefore + moved.length;
      if (taken.length > 0) {
        setConflict({ target, items: taken, movedCount });
        return;
      }
      if (movedCount > 0) {
        showToast(
          movedCount === 1 && moved.length === 1
            ? `${describeItems(moved)} moved to ${target.name}.`
            : `${countItems(movedCount)} moved to ${target.name}.`,
        );
      }
      onDone();
    },
  });
  const error = move.isError && (
    <p className="new-folder-form__error" role="alert">
      <Icon icon={CircleExclamationPoint} size={16} />
      <span>{MOVE_FAILED_MESSAGE}</span>
    </p>
  );

  if (conflict !== null) {
    const { target, items: taken, movedCount } = conflict;
    return (
      <TakenNames conflict={conflict} error={error}>
        <Button
          onPress={() => {
            if (movedCount > 0) {
              showToast(`${countItems(movedCount)} moved to ${target.name}.`);
            }
            onDone();
          }}
        >
          Skip
        </Button>
        <Button
          variant="primary"
          isPending={move.isPending}
          onPress={() => {
            move.mutate({
              target,
              items: taken,
              onConflict: "rename",
              movedBefore: movedCount,
            });
          }}
        >
          Keep both
        </Button>
      </TakenNames>
    );
  }
  return (
    <FolderPicker
      startId={fromFolderId}
      moving={items}
      error={error}
      isPending={move.isPending}
      onCancel={onDone}
      onChoose={(target) => {
        move.mutate({ target, items, onConflict: "fail", movedBefore: 0 });
      }}
    />
  );
}

/**
 * The items with one outcome.
 * @param items The items that were sent.
 * @param results The answer.
 * @param outcome The outcome to look for.
 * @returns The matching items.
 */
function withOutcome(
  items: readonly NamedItem[],
  results: readonly ItemResult[],
  outcome: ItemResult["outcome"],
): NamedItem[] {
  const ids = new Set(
    results.filter((r) => r.outcome === outcome).map((r) => r.id),
  );
  return items.filter((item) => ids.has(item.id));
}

/** Props of {@link TakenNames}. */
interface TakenNamesProps {
  conflict: Conflict;
  error: ReactNode;
  /** The buttons. */
  children: ReactNode;
}

/** Says which names are taken in the new folder. */
function TakenNames({
  conflict: { target, items },
  error,
  children,
}: TakenNamesProps): JSX.Element {
  const textRef = useRef<HTMLParagraphElement>(null);
  // The button that was pressed is gone, so focus moves to the question.
  useEffect(() => {
    textRef.current?.focus();
  }, []);
  const more = items.length - MAX_LISTED_NAMES;
  return (
    <>
      <p ref={textRef} tabIndex={-1} className="move-dialog__text">
        {items.length === 1
          ? `${target.name} already has something named ${describeItems(items)}.`
          : `${target.name} already has something with each of these names:`}
      </p>
      {items.length > 1 && (
        <ul className="move-dialog__names">
          {items.slice(0, MAX_LISTED_NAMES).map((item) => (
            <li key={item.id}>{item.name}</li>
          ))}
          {more > 0 && <li>{`and ${String(more)} more`}</li>}
        </ul>
      )}
      <p className="move-dialog__text">
        Keep both puts a number after the name. Skip leaves{" "}
        {items.length === 1 ? "it" : "them"} here.
      </p>
      {error}
      <DialogActions>{children}</DialogActions>
    </>
  );
}

/** Props of {@link FolderPicker}. */
interface FolderPickerProps {
  /** The folder to start in, where the items are now. */
  startId: string;
  /** Folders among these cannot be opened: nothing moves into itself. */
  moving: readonly ItemRef[];
  error: ReactNode;
  isPending: boolean;
  onCancel: () => void;
  onChoose: (target: Target) => void;
}

/** One folder at a time: up to its parent, down into its sub-folders. */
function FolderPicker({
  startId,
  moving,
  error,
  isPending,
  onCancel,
  onChoose,
}: FolderPickerProps): JSX.Element {
  const { me } = useAppServices();
  const [folderId, setFolderId] = useState(startId);
  const listing = useFolderListing(folderId);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const pages = listing.data?.pages ?? [];
  const folder = pages[0]?.folder;
  const parent = pages[0]?.breadcrumbs.at(-2);
  const folders = pages.flatMap((page) => page.folders);
  // Folders come before files, so a page with a file has shown them all.
  const hasMoreFolders =
    listing.hasNextPage && pages.every((page) => page.files.length === 0);

  // Opening a folder replaces the button that was pressed.
  const shownId = folder?.id;
  const lastShown = useRef<string | null>(null);
  useEffect(() => {
    if (shownId === undefined) return;
    if (lastShown.current !== null && lastShown.current !== shownId) {
      headingRef.current?.focus();
    }
    lastShown.current = shownId;
  }, [shownId]);

  return (
    <>
      <div className="move-dialog__picker">
        {folder === undefined ? (
          listing.isError ? (
            <>
              <p role="alert">{PICKER_FAILED_MESSAGE}</p>
              <Button
                isPending={listing.isFetching}
                onPress={() => {
                  if (folderId === me.homeFolder.id) void listing.refetch();
                  else setFolderId(me.homeFolder.id);
                }}
              >
                {folderId === me.homeFolder.id
                  ? "Try again"
                  : `Go to ${me.homeFolder.name}`}
              </Button>
            </>
          ) : (
            <p role="status">Loading the folder…</p>
          )
        ) : (
          <>
            <h3 ref={headingRef} tabIndex={-1} className="move-dialog__folder">
              {folder.name}
            </h3>
            <ul
              className="move-dialog__list"
              aria-label={`Folders in ${folder.name}`}
            >
              {parent !== undefined && (
                <li>
                  <Button
                    variant="quiet"
                    size="small"
                    icon={CornerLeftUp}
                    className="move-dialog__open"
                    onPress={() => {
                      setFolderId(parent.id);
                    }}
                  >
                    Up to {parent.name}
                  </Button>
                </li>
              )}
              {folders.map((entry) => (
                <li key={entry.id}>
                  <Button
                    variant="quiet"
                    size="small"
                    icon={Folder}
                    className="move-dialog__open"
                    isDisabled={moving.some((item) => item.id === entry.id)}
                    onPress={() => {
                      setFolderId(entry.id);
                    }}
                  >
                    {entry.name}
                  </Button>
                </li>
              ))}
              {hasMoreFolders && (
                <li>
                  <Button
                    size="small"
                    isPending={listing.isFetchingNextPage}
                    onPress={() => {
                      void listing.fetchNextPage();
                    }}
                  >
                    Load more
                  </Button>
                </li>
              )}
            </ul>
            {folders.length === 0 && !hasMoreFolders && (
              <p className="move-dialog__none">No folders in here.</p>
            )}
          </>
        )}
      </div>
      {error}
      <DialogActions>
        <Button onPress={onCancel}>Cancel</Button>
        <Button
          variant="primary"
          isPending={isPending}
          isDisabled={folder === undefined || folder.id === startId}
          onPress={() => {
            if (folder !== undefined) onChoose(folder);
          }}
        >
          Move here
        </Button>
      </DialogActions>
    </>
  );
}
