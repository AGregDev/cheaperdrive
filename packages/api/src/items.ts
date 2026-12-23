/**
 * Renaming, moving and trashing files and folders (ADR 0023). `move`, `trash`,
 * `restore` and `delete` take a list, and answer for each item on its own: one
 * name that is taken does not stop the others.
 */
import { z } from "zod";

/** Most items in one request. */
export const MAX_ITEMS = 100;

/** Most entries in one page of `GET /api/trash`. */
export const TRASH_PAGE_SIZE = 100;

/** A file or a folder. */
export const ItemKind = z.enum(["file", "folder"]);
/** One of {@link ItemKind}'s values. */
export type ItemKind = z.infer<typeof ItemKind>;

/** Points at one file or folder. */
export const ItemRef = z.object({ kind: ItemKind, id: z.uuid() });
/** A parsed {@link ItemRef}. */
export type ItemRef = z.infer<typeof ItemRef>;

/** `POST /api/items/trash`, `/restore` and `/delete`: what to act on. */
export const ItemsRequest = z.object({
  items: z.array(ItemRef).min(1).max(MAX_ITEMS),
});
/** A parsed {@link ItemsRequest}. */
export type ItemsRequest = z.infer<typeof ItemsRequest>;

/** `POST /api/items/move`: put the items in `folderId`. */
export const MoveItemsRequest = ItemsRequest.extend({
  folderId: z.uuid(),
  /**
   * For names taken in the new folder: `fail` leaves those items where they
   * are, `rename` moves them as `name (2).ext`. Defaults to `fail`.
   */
  onConflict: z.enum(["fail", "rename"]).optional(),
});
/** A parsed {@link MoveItemsRequest}. */
export type MoveItemsRequest = z.infer<typeof MoveItemsRequest>;

/** What happened to one item. */
export const ItemOutcome = z.enum([
  /** It worked, or there was nothing left to do. */
  "done",
  /** The name is taken in the new folder; the item stays where it was. */
  "name_conflict",
  /** No such item, or one this user may not see, or not in the right state. */
  "not_found",
  /** A home folder, a folder moved into itself, or folders nested too deep. */
  "not_allowed",
]);
/** One of {@link ItemOutcome}'s values. */
export type ItemOutcome = z.infer<typeof ItemOutcome>;

/** The result for one item. `name` and `folderId` say where it is now, when `done`. */
export const ItemResult = ItemRef.extend({
  outcome: ItemOutcome,
  name: z.string().min(1).optional(),
  folderId: z.uuid().optional(),
});
/** A parsed {@link ItemResult}. */
export type ItemResult = z.infer<typeof ItemResult>;

/** The answer to every `POST /api/items/*`: one result per different item, in order. */
export const ItemResults = z.object({ results: z.array(ItemResult) });
/** A parsed {@link ItemResults}. */
export type ItemResults = z.infer<typeof ItemResults>;

/** One line of the trash: something the user put there, not what is inside it. */
export const TrashEntry = ItemRef.extend({
  name: z.string().min(1),
  /** Bytes, for a file; `null` for a folder. */
  size: z.int().nonnegative().nullable(),
  trashedAt: z.int().positive(),
  /** From this time on it can be deleted for good. */
  deleteAfter: z.int().positive(),
  /** Where a restore puts it: its old folder, or the home folder when that is gone. */
  restoreTo: z.object({ id: z.uuid(), name: z.string().min(1) }),
});
/** A parsed {@link TrashEntry}. */
export type TrashEntry = z.infer<typeof TrashEntry>;

/** `GET /api/trash`: the user's trash, newest first. `nextCursor` is `null` on the last page. */
export const TrashList = z.object({
  items: z.array(TrashEntry),
  /** Days an item stays in the trash. */
  trashDays: z.int().positive(),
  nextCursor: z.string().min(1).nullable(),
});
/** A parsed {@link TrashList}. */
export type TrashList = z.infer<typeof TrashList>;

/**
 * `POST /api/trash/empty`: delete everything trashed up to this time for good.
 * Send the newest `trashedAt` the person has seen, so that nothing goes that
 * was trashed since, for example on another device.
 */
export const EmptyTrashRequest = z.object({ trashedUpTo: z.int().positive() });
/** A parsed {@link EmptyTrashRequest}. */
export type EmptyTrashRequest = z.infer<typeof EmptyTrashRequest>;
