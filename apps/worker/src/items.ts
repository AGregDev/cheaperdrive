/**
 * Rename, move, trash, restore and delete files and folders (ADR 0023).
 *
 * Trashing marks only the item itself: what is inside a trashed folder counts
 * as trashed because {@link folderAccess} looks at every folder above. So each
 * action costs the same for one photo and for a folder of ten thousand.
 *
 * Workers Free allows 50 D1 queries per request, so the actions on a list read
 * and write all their items in one statement, never one statement per item.
 */
import {
  CreatedFolder,
  type ConflictPolicy,
  type FileEntry,
  type ItemKind,
  type ItemOutcome,
  type ItemRef,
  type ItemResult,
  type MoveItemsRequest,
} from "@cheaperdrive/api";
import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import { z } from "zod";
import { allRows, firstRow, isNameConflict, type Db } from "./db";
import { ApiError } from "./errors";
import { fileAccess } from "./files";
import { nameKey, nameProblem, numberedName } from "./names";
import {
  commonErrors,
  errorContent,
  userSecurity,
  type AppEnv,
} from "./routing";
import {
  CreatedFolderSchema,
  FileEntrySchema,
  IdParamsSchema,
  ItemResultsSchema,
  ItemsRequestSchema,
  MoveItemsRequestSchema,
  RenameRequestSchema,
} from "./schemas";
import { purgeTrash, TRASH_CUTOFF_SQL } from "./trash";
import { folderAccess, liveFolderSql, MAX_TREE_DEPTH } from "./tree";
import type { CurrentUser } from "./users";
import { uuidv7 } from "./uuid";

/** Tries at a write that lost a name to another request in between. */
const MAX_ATTEMPTS = 3;

const ItemRow = z.object({
  kind: z.enum(["file", "folder"]),
  id: z.string(),
  name: z.string(),
  /** `null` for a home folder. */
  parent_id: z.string().nullable(),
  /** The item's own mark. */
  trashed_at: z.number().nullable(),
  /** 1 when a folder above it is in the trash. */
  parent_trashed: z.number(),
  /** Whose home folder it is in. */
  root_owner_id: z.string().nullable(),
  /** 1 when its time in the trash is over. */
  expired: z.number(),
});
type Item = z.infer<typeof ItemRow>;

function keyOf(item: { kind: ItemKind; id: string }): string {
  return `${item.kind}:${item.id}`;
}

/** The different items of a request, in order. */
function distinct(items: readonly ItemRef[]): ItemRef[] {
  return [...new Map(items.map((item) => [keyOf(item), item])).values()];
}

/**
 * Reads the items `userId` may change, by {@link keyOf}. An item missing from
 * the result does not exist or is not theirs. The walk up to the root decides,
 * as in {@link folderAccess}; folder members (slice 7) plug in here as well.
 */
async function loadItems(
  db: Db,
  userId: string,
  items: readonly ItemRef[],
  now: number,
): Promise<Map<string, Item>> {
  const found = await allRows(
    ItemRow,
    db
      .prepare(
        `WITH RECURSIVE
         want (kind, id) AS (
           SELECT value ->> 'kind', value ->> 'id' FROM json_each(?1)),
         item (kind, id, name, parent_id, trashed_at, owner_id) AS (
           SELECT 'file', f.id, f.name, f.folder_id, f.trashed_at, NULL
           FROM want JOIN files f ON f.id = want.id WHERE want.kind = 'file'
           UNION ALL
           SELECT 'folder', f.id, f.name, f.parent_id, f.trashed_at, f.owner_id
           FROM want JOIN folders f ON f.id = want.id WHERE want.kind = 'folder'),
         up (kind, id, owner_id, parent_id, trashed, depth) AS (
           SELECT i.kind, i.id, p.owner_id, p.parent_id, p.trashed_at IS NOT NULL, 0
           FROM item i JOIN folders p ON p.id = i.parent_id
           UNION ALL
           SELECT up.kind, up.id, p.owner_id, p.parent_id,
             up.trashed OR p.trashed_at IS NOT NULL, up.depth + 1
           FROM up JOIN folders p ON p.id = up.parent_id WHERE up.depth < ?2)
         SELECT i.kind, i.id, i.name, i.parent_id, i.trashed_at,
           ifnull(up.trashed, 0) AS parent_trashed,
           iif(i.parent_id IS NULL, i.owner_id, up.owner_id) AS root_owner_id,
           ifnull(i.trashed_at <= ${TRASH_CUTOFF_SQL("?3")}, 0) AS expired
         FROM item i LEFT JOIN up
           ON up.kind = i.kind AND up.id = i.id AND up.parent_id IS NULL`,
      )
      .bind(JSON.stringify(items), MAX_TREE_DEPTH, now),
  );
  return new Map(
    found
      .filter((item) => item.root_owner_id === userId)
      .map((item) => [keyOf(item), item]),
  );
}

/** A name wanted in a folder. */
interface Wanted {
  folderId: string;
  name: string;
}

const FOLDER_KEY = z.object({ folder_id: z.string(), name_key: z.string() });

/** One string per folder and name key; neither part can contain a slash. */
function slot(folderId: string, key: string): string {
  return `${folderId}/${key}`;
}

/** Which of these names a live file or folder already has, as {@link slot}s. */
async function takenSlots(
  db: Db,
  wanted: readonly Wanted[],
): Promise<Set<string>> {
  const taken = await allRows(
    FOLDER_KEY,
    db
      .prepare(
        `WITH want (folder_id, name_key) AS (
           SELECT value ->> 0, value ->> 1 FROM json_each(?1))
         SELECT folder_id, name_key FROM want
         WHERE EXISTS (SELECT 1 FROM files f
             WHERE f.folder_id = want.folder_id AND f.name_key = want.name_key
               AND f.trashed_at IS NULL)
           OR EXISTS (SELECT 1 FROM folders f
             WHERE ifnull(f.parent_id, '') = want.folder_id
               AND f.name_key = want.name_key AND f.trashed_at IS NULL)`,
      )
      .bind(JSON.stringify(wanted.map((w) => [w.folderId, nameKey(w.name)]))),
  );
  return new Set(taken.map((row) => slot(row.folder_id, row.name_key)));
}

/**
 * The numbers each round tries: where they start, and how many. The first round
 * is enough as a rule. When everything up to `name (111)` is taken, the last
 * round starts at a random number for each item, so that a restore finds a
 * name in any folder. 100 long names with 50 numbers each stay below the 2 MB
 * that D1 takes in one parameter.
 */
const NUMBER_ROUNDS: readonly { start: () => number; count: number }[] = [
  { start: () => 2, count: 10 },
  { start: () => 12, count: 50 },
  { start: () => 62, count: 50 },
  { start: () => 1_000 + Math.floor(Math.random() * 1_000_000), count: 50 },
];

/**
 * The name each item gets in its folder: its own when it is free; else with
 * `rename` the first free `name (n).ext`, and with `fail` `undefined`. Two
 * items of one request never get the same name.
 */
async function freeNames(
  db: Db,
  wanted: readonly Wanted[],
  policy: ConflictPolicy,
): Promise<(string | undefined)[]> {
  const used = await takenSlots(db, wanted);
  const claim = ({ folderId, name }: Wanted): string | undefined => {
    const place = slot(folderId, nameKey(name));
    if (used.has(place)) {
      return undefined;
    }
    used.add(place);
    return name;
  };
  const names = wanted.map(claim);
  if (policy === "fail") {
    return names;
  }
  for (const round of NUMBER_ROUNDS) {
    const open = wanted.flatMap((want, index) =>
      names[index] === undefined ? [{ want, index }] : [],
    );
    if (open.length === 0) {
      break;
    }
    const candidates = open.map(({ want, index }) => {
      const start = round.start();
      return {
        index,
        names: Array.from({ length: round.count }, (_, i) => ({
          folderId: want.folderId,
          name: numberedName(want.name, start + i),
        })).filter(({ name }) => nameProblem(name) === undefined),
      };
    });
    const taken = await takenSlots(
      db,
      candidates.flatMap((candidate) => candidate.names),
    );
    for (const place of taken) {
      used.add(place);
    }
    for (const candidate of candidates) {
      for (const want of candidate.names) {
        const name = claim(want);
        if (name !== undefined) {
          names[candidate.index] = name;
          break;
        }
      }
    }
  }
  return names;
}

/** One item to write: its new place, and the id of its activity event. */
interface Placement {
  item: Item;
  folderId: string;
  name: string;
}

/** SQL for the rows of {@link placementsJson}. */
const PLACED = `placed (kind, id, folder_id, name, name_key, old_folder_id, trashed_at, event_id, old_name) AS (
  SELECT value ->> 0, value ->> 1, value ->> 2, value ->> 3, value ->> 4,
    value ->> 5, value ->> 6, value ->> 7, value ->> 8
  FROM json_each(?1))`;

function placementsJson(placements: readonly Placement[], now: number): string {
  return JSON.stringify(
    placements.map(({ item, folderId, name }) => [
      item.kind,
      item.id,
      folderId,
      name,
      nameKey(name),
      item.parent_id,
      item.trashed_at,
      uuidv7(now),
      item.name,
    ]),
  );
}

const IdRow = z.object({ kind: z.enum(["file", "folder"]), id: z.string() });

/**
 * Writes the placements in one transaction, for a move or a restore, and
 * returns the {@link keyOf} of the items written. An item that was renamed,
 * moved, trashed or restored since it was read is left alone, and so is one
 * whose new folder was trashed or deleted. Throws D1's error when a name was
 * taken in between.
 */
async function place(
  db: Db,
  user: CurrentUser,
  action: "move" | "restore",
  placements: readonly Placement[],
  now: number,
): Promise<Set<string>> {
  const json = placementsJson(placements, now);
  const write = (kind: ItemKind) => {
    const table = kind === "file" ? "files" : "folders";
    const parent = kind === "file" ? "folder_id" : "parent_id";
    // Two people could each move a folder into the other's at the same moment.
    // Read inside the transaction, the way up from the new folder must not
    // meet the folder itself.
    const noLoop =
      kind === "file"
        ? ""
        : `AND NOT EXISTS (
             WITH RECURSIVE up (id, parent_id) AS (
               SELECT f.id, f.parent_id FROM folders f WHERE f.id = placed.folder_id
               UNION
               SELECT f.id, f.parent_id FROM folders f JOIN up ON f.id = up.parent_id)
             SELECT 1 FROM up WHERE up.id = placed.id)`;
    return db
      .prepare(
        `WITH ${PLACED}
         UPDATE ${table} AS t
         SET ${parent} = placed.folder_id, name = placed.name, name_key = placed.name_key,
           trashed_at = NULL, trashed_by = NULL, trash_root_id = NULL
         FROM placed
         WHERE placed.kind = '${kind}' AND t.id = placed.id
           AND t.${parent} = placed.old_folder_id
           AND t.name = placed.old_name
           AND t.trashed_at IS placed.trashed_at
           AND ${liveFolderSql("placed.folder_id")} ${noLoop}
         RETURNING '${kind}' AS kind, id`,
      )
      .bind(json);
  };
  const [files, folders] = await db.batch([
    write("file"),
    write("folder"),
    db
      .prepare(
        `WITH ${PLACED}
         INSERT INTO activity_events (id, at, actor_user_id, action, target_kind, target_id, details)
         SELECT event_id, ?2, ?3, kind || '.${action}', kind, id,
           json_object('name', name, 'from', old_folder_id, 'to', folder_id)
         FROM placed
         WHERE EXISTS (SELECT 1 FROM files f WHERE placed.kind = 'file'
             AND f.id = placed.id AND f.folder_id = placed.folder_id
             AND f.name = placed.name AND f.trashed_at IS NULL)
           OR EXISTS (SELECT 1 FROM folders f WHERE placed.kind = 'folder'
             AND f.id = placed.id AND f.parent_id = placed.folder_id
             AND f.name = placed.name AND f.trashed_at IS NULL)`,
      )
      .bind(json, now, user.id),
  ]);
  const written = z
    .array(IdRow)
    .parse([...(files?.results ?? []), ...(folders?.results ?? [])]);
  return new Set(written.map(keyOf));
}

/** Runs `attempt` again when it lost a name to another request. */
async function retryOnConflict<T>(attempt: () => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries += 1) {
    try {
      return await attempt();
    } catch (error) {
      if (!isNameConflict(error)) {
        throw error;
      }
      if (tries >= MAX_ATTEMPTS) {
        throw new ApiError("name_conflict");
      }
    }
  }
}

/** Levels of sub-folders below each folder, trashed ones too: they may come back. */
async function heights(
  db: Db,
  folderIds: readonly string[],
): Promise<Map<string, number>> {
  if (folderIds.length === 0) {
    return new Map();
  }
  const found = await allRows(
    z.object({ id: z.string(), height: z.number() }),
    db
      .prepare(
        `WITH RECURSIVE down (top, id, depth) AS (
           SELECT value, value, 0 FROM json_each(?1)
           UNION ALL
           SELECT down.top, f.id, down.depth + 1
           FROM down JOIN folders f ON f.parent_id = down.id WHERE down.depth < ?2)
         SELECT top AS id, max(depth) AS height FROM down GROUP BY top`,
      )
      .bind(JSON.stringify(folderIds), MAX_TREE_DEPTH + 1),
  );
  return new Map(found.map((row) => [row.id, row.height]));
}

/** Results in the order of the request. */
class Results {
  readonly #items: ItemRef[];
  readonly #results = new Map<string, ItemResult>();

  constructor(items: ItemRef[]) {
    this.#items = items;
  }

  set(item: ItemRef, outcome: ItemOutcome, at?: Omit<Placement, "item">): void {
    this.#results.set(keyOf(item), {
      kind: item.kind,
      id: item.id,
      outcome,
      ...at,
    });
  }

  /** Records the items that {@link place} wrote; the others were gone. */
  setPlaced(placements: readonly Placement[], written: Set<string>): void {
    for (const { item, folderId, name } of placements) {
      if (written.has(keyOf(item))) {
        this.set(item, "done", { folderId, name });
      } else {
        this.set(item, "not_found");
      }
    }
  }

  list(): ItemResult[] {
    return this.#items.map(
      (item) =>
        this.#results.get(keyOf(item)) ?? { ...item, outcome: "not_found" },
    );
  }
}

/**
 * Moves items into a folder. No bytes move: only the rows change (ADR 0006).
 * Throws {@link ApiError} `not_found` when the user may not see the folder.
 */
export async function moveItems(
  db: Db,
  user: CurrentUser,
  request: MoveItemsRequest,
  now: number = Date.now(),
): Promise<ItemResult[]> {
  const items = distinct(request.items);
  const target = await folderAccess(db, user.id, request.folderId);
  if (target === undefined) {
    throw new ApiError("not_found");
  }
  const above = new Set(target.breadcrumbs.map((folder) => folder.id));
  return retryOnConflict(async () => {
    const results = new Results(items);
    const loaded = await loadItems(db, user.id, items, now);
    const live = items.flatMap((ref) => {
      const item = loaded.get(keyOf(ref));
      return item?.trashed_at === null && item.parent_trashed === 0
        ? [item]
        : [];
    });
    const height = await heights(
      db,
      live.flatMap((item) => (item.kind === "folder" ? [item.id] : [])),
    );
    const moving: Item[] = [];
    for (const item of live) {
      // Breadcrumbs hold the root too, so their number is the depth of
      // whatever is put in the target. See createFolder's route.
      const depth = target.breadcrumbs.length + (height.get(item.id) ?? 0);
      if (item.parent_id === request.folderId) {
        results.set(item, "done", {
          folderId: request.folderId,
          name: item.name,
        });
      } else if (
        item.parent_id === null ||
        (item.kind === "folder" &&
          (above.has(item.id) || depth > MAX_TREE_DEPTH))
      ) {
        results.set(item, "not_allowed");
      } else {
        moving.push(item);
      }
    }
    if (moving.length === 0) {
      return results.list();
    }
    const names = await freeNames(
      db,
      moving.map((item) => ({ folderId: request.folderId, name: item.name })),
      request.onConflict ?? "fail",
    );
    const placements: Placement[] = [];
    for (const [index, item] of moving.entries()) {
      const name = names[index];
      if (name === undefined) {
        results.set(item, "name_conflict");
      } else {
        placements.push({ item, folderId: request.folderId, name });
      }
    }
    if (placements.length > 0) {
      results.setPlaced(
        placements,
        await place(db, user, "move", placements, now),
      );
    }
    return results.list();
  });
}

/**
 * Takes items out of the trash, back to the folder they were in, or to the
 * home folder when that one is gone or trashed itself. When the name has been
 * taken meanwhile, the item gets a number: a restore never fails on a name.
 */
export async function restoreItems(
  db: Db,
  user: CurrentUser,
  request: readonly ItemRef[],
  now: number = Date.now(),
): Promise<ItemResult[]> {
  const items = distinct(request);
  return retryOnConflict(async () => {
    const results = new Results(items);
    const loaded = await loadItems(db, user.id, items, now);
    const back = items.flatMap((ref) => {
      const item = loaded.get(keyOf(ref));
      if (
        item === undefined ||
        item.trashed_at === null ||
        item.parent_id === null ||
        item.expired === 1
      ) {
        return [];
      }
      const folderId =
        item.parent_trashed === 1 ? user.homeFolder.id : item.parent_id;
      return [{ item, folderId, name: item.name }];
    });
    if (back.length === 0) {
      return results.list();
    }
    const names = await freeNames(db, back, "rename");
    const placements: Placement[] = [];
    for (const [index, { item, folderId }] of back.entries()) {
      const name = names[index];
      if (name === undefined) {
        results.set(item, "name_conflict");
      } else {
        placements.push({ item, folderId, name });
      }
    }
    results.setPlaced(
      placements,
      await place(db, user, "restore", placements, now),
    );
    return results.list();
  });
}

/**
 * The marks on the items of a list: ids and activity event ids as JSON, for
 * one statement per table.
 */
function marksJson(items: readonly Item[], now: number): string {
  return JSON.stringify(
    items.map((item) => [item.kind, item.id, uuidv7(now), item.name]),
  );
}

const MARKED = `marked (kind, id, event_id, name) AS (
  SELECT value ->> 0, value ->> 1, value ->> 2, value ->> 3 FROM json_each(?1))`;

/** Puts items in the trash. What is inside a folder goes with it. */
export async function trashItems(
  db: Db,
  user: CurrentUser,
  request: readonly ItemRef[],
  now: number = Date.now(),
): Promise<ItemResult[]> {
  const items = distinct(request);
  const results = new Results(items);
  const loaded = await loadItems(db, user.id, items, now);
  const going: Item[] = [];
  for (const ref of items) {
    const item = loaded.get(keyOf(ref));
    if (item?.trashed_at !== null || item.parent_trashed === 1) {
      continue;
    }
    if (item.parent_id === null) {
      results.set(item, "not_allowed");
    } else {
      going.push(item);
    }
  }
  if (going.length === 0) {
    return results.list();
  }
  const json = marksJson(going, now);
  const mark = (kind: ItemKind) =>
    db
      .prepare(
        `WITH ${MARKED}
         UPDATE ${kind === "file" ? "files" : "folders"}
         SET trashed_at = ?2, trashed_by = ?3, trash_root_id = id
         WHERE id IN (SELECT id FROM marked WHERE kind = '${kind}')
           AND trashed_at IS NULL
         RETURNING '${kind}' AS kind, id`,
      )
      .bind(json, now, user.id);
  const [files, folders] = await db.batch([
    mark("file"),
    mark("folder"),
    db
      .prepare(
        `WITH ${MARKED}
         INSERT INTO activity_events (id, at, actor_user_id, action, target_kind, target_id, details)
         SELECT event_id, ?2, ?3, kind || '.trash', kind, id, json_object('name', name)
         FROM marked`,
      )
      .bind(json, now, user.id),
  ]);
  const written = new Set(
    z
      .array(IdRow)
      .parse([...(files?.results ?? []), ...(folders?.results ?? [])])
      .map(keyOf),
  );
  for (const item of going) {
    results.set(item, written.has(keyOf(item)) ? "done" : "not_found");
  }
  return results.list();
}

/**
 * Deletes items in the trash for good. This only ends their time there: they
 * leave the trash at once, and the purge job removes files and bytes after.
 */
export async function deleteItems(
  db: Db,
  user: CurrentUser,
  request: readonly ItemRef[],
  now: number = Date.now(),
): Promise<ItemResult[]> {
  const items = distinct(request);
  const results = new Results(items);
  const loaded = await loadItems(db, user.id, items, now);
  const going = items.flatMap((ref) => {
    const item = loaded.get(keyOf(ref));
    return item === undefined || item.trashed_at === null || item.expired === 1
      ? []
      : [item];
  });
  if (going.length === 0) {
    return results.list();
  }
  const json = marksJson(going, now);
  const expire = (kind: ItemKind) =>
    db
      .prepare(
        `WITH ${MARKED}
         UPDATE ${kind === "file" ? "files" : "folders"} SET trashed_at = 0
         WHERE id IN (SELECT id FROM marked WHERE kind = '${kind}')
           AND trashed_at > 0
         RETURNING '${kind}' AS kind, id`,
      )
      .bind(json);
  const [files, folders] = await db.batch([
    expire("file"),
    expire("folder"),
    db
      .prepare(
        `WITH ${MARKED}
         INSERT INTO activity_events (id, at, actor_user_id, action, target_kind, target_id, details)
         SELECT event_id, ?2, ?3, kind || '.delete', kind, id, json_object('name', name)
         FROM marked`,
      )
      .bind(json, now, user.id),
  ]);
  const written = new Set(
    z
      .array(IdRow)
      .parse([...(files?.results ?? []), ...(folders?.results ?? [])])
      .map(keyOf),
  );
  for (const item of going) {
    results.set(item, written.has(keyOf(item)) ? "done" : "not_found");
  }
  return results.list();
}

/**
 * Gives a file or folder a new name, stored in NFC. Throws {@link ApiError}
 * `not_found`, `name_conflict`, or `invalid_request` for a home folder.
 */
async function renameItem(
  db: Db,
  user: CurrentUser,
  ref: ItemRef,
  name: string,
  now: number,
): Promise<string> {
  const item = (await loadItems(db, user.id, [ref], now)).get(keyOf(ref));
  if (item?.trashed_at !== null || item.parent_trashed === 1) {
    throw new ApiError("not_found");
  }
  if (item.parent_id === null) {
    throw new ApiError(
      "invalid_request",
      "Your home folder cannot be renamed.",
    );
  }
  const nfc = name.normalize("NFC");
  if (nfc === item.name) {
    return nfc;
  }
  let renamed: D1Result | undefined;
  try {
    [renamed] = await db.batch([
      db
        .prepare(
          `UPDATE ${ref.kind === "file" ? "files" : "folders"} SET name = ?2, name_key = ?3
           WHERE id = ?1 AND trashed_at IS NULL RETURNING id`,
        )
        .bind(ref.id, nfc, nameKey(nfc)),
      db
        .prepare(
          `INSERT INTO activity_events (id, at, actor_user_id, action, target_kind, target_id, details)
           VALUES (?1, ?2, ?3, ?4 || '.rename', ?4, ?5, json_object('name', ?6, 'oldName', ?7))`,
        )
        .bind(uuidv7(now), now, user.id, ref.kind, ref.id, nfc, item.name),
    ]);
  } catch (error) {
    if (isNameConflict(error)) {
      throw new ApiError("name_conflict");
    }
    throw error;
  }
  if (renamed?.results.length !== 1) {
    throw new ApiError("not_found");
  }
  return nfc;
}

/** Renames a file and returns it as it is now. */
export async function renameFile(
  db: Db,
  user: CurrentUser,
  id: string,
  name: string,
  now: number = Date.now(),
): Promise<FileEntry> {
  await renameItem(db, user, { kind: "file", id }, name, now);
  const access = await fileAccess(db, user.id, id);
  if (access === undefined) {
    throw new ApiError("not_found");
  }
  return access.file;
}

const FolderRow = z.object({
  id: z.string(),
  parent_id: z.string(),
  name: z.string(),
  created_at: z.number(),
  updated_at: z.number(),
});

/** Renames a folder and returns it as it is now. */
export async function renameFolder(
  db: Db,
  user: CurrentUser,
  id: string,
  name: string,
  now: number = Date.now(),
): Promise<CreatedFolder> {
  await renameItem(db, user, { kind: "folder", id }, name, now);
  const row = await firstRow(
    FolderRow,
    db
      .prepare(
        "SELECT id, parent_id, name, created_at, updated_at FROM folders WHERE id = ?1",
      )
      .bind(id),
  );
  if (row === undefined) {
    throw new ApiError("not_found");
  }
  return CreatedFolder.parse({
    id: row.id,
    parentId: row.parent_id,
    name: row.name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

const renameErrors = {
  400: errorContent(
    "`invalid_name`: the name breaks a name rule; `invalid_request`: a malformed id, or a home folder.",
  ),
  404: errorContent(
    "`not_found`: no such live item, or one this user may not see.",
  ),
  409: errorContent(
    "`name_conflict`: a live file or folder next to it has this name.",
  ),
  ...commonErrors(true),
};

const renameRequest = {
  params: IdParamsSchema,
  body: {
    required: true,
    content: { "application/json": { schema: RenameRequestSchema } },
  },
};

const renameFileRoute = createRoute({
  method: "patch",
  path: "/api/files/{id}",
  summary: "Rename a file",
  description: "The file keeps its id, its bytes and its share links.",
  security: userSecurity,
  request: renameRequest,
  responses: {
    200: {
      description: "The file with its new name.",
      content: { "application/json": { schema: FileEntrySchema } },
    },
    ...renameErrors,
  },
});

const renameFolderRoute = createRoute({
  method: "patch",
  path: "/api/folders/{id}",
  summary: "Rename a folder",
  description:
    "The folder keeps its id, its content and its share links. Home folders cannot be renamed.",
  security: userSecurity,
  request: renameRequest,
  responses: {
    200: {
      description: "The folder with its new name.",
      content: { "application/json": { schema: CreatedFolderSchema } },
    },
    ...renameErrors,
  },
});

const resultsResponse = {
  description: "What happened to each item.",
  content: { "application/json": { schema: ItemResultsSchema } },
};

const moveItemsRoute = createRoute({
  method: "post",
  path: "/api/items/move",
  summary: "Move files and folders",
  description:
    "Moves up to 100 items into one folder. Each item gets its own result: a taken name (with `onConflict: fail`), a home folder or a folder moved into itself does not stop the others.",
  security: userSecurity,
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: MoveItemsRequestSchema } },
    },
  },
  responses: {
    200: resultsResponse,
    400: errorContent("`invalid_request`: the body is not valid."),
    404: errorContent(
      "`not_found`: no such live target folder, or one this user may not see.",
    ),
    409: errorContent(
      "`name_conflict`: other requests kept taking the names; nothing was moved.",
    ),
    ...commonErrors(true),
  },
});

const itemsBody = {
  body: {
    required: true,
    content: { "application/json": { schema: ItemsRequestSchema } },
  },
};

const trashItemsRoute = createRoute({
  method: "post",
  path: "/api/items/trash",
  summary: "Move files and folders to the trash",
  description:
    "Up to 100 items. A folder takes everything in it along. Share links to a trashed item stop working until it is restored.",
  security: userSecurity,
  request: itemsBody,
  responses: {
    200: resultsResponse,
    400: errorContent("`invalid_request`: the body is not valid."),
    ...commonErrors(true),
  },
});

const restoreItemsRoute = createRoute({
  method: "post",
  path: "/api/items/restore",
  summary: "Restore files and folders from the trash",
  description:
    "Up to 100 items. Each goes back to its old folder, or to the home folder when that is gone. If its name is taken there, it gets a number; the result has the name and folder.",
  security: userSecurity,
  request: itemsBody,
  responses: {
    200: resultsResponse,
    400: errorContent("`invalid_request`: the body is not valid."),
    409: errorContent(
      "`name_conflict`: other requests kept taking the names; nothing was restored.",
    ),
    ...commonErrors(true),
  },
});

const deleteItemsRoute = createRoute({
  method: "post",
  path: "/api/items/delete",
  summary: "Delete files and folders in the trash for good",
  description:
    "Up to 100 items that are in the trash. This cannot be undone. The items are gone at once; their space is freed in the background.",
  security: userSecurity,
  request: itemsBody,
  responses: {
    200: resultsResponse,
    400: errorContent("`invalid_request`: the body is not valid."),
    ...commonErrors(true),
  },
});

/** Adds the rename, move, trash, restore and delete routes to `app`. */
export function registerItemRoutes(app: OpenAPIHono<AppEnv>): void {
  app.openapi(renameFileRoute, async (c) => {
    const { id } = c.req.valid("param");
    const { name } = c.req.valid("json");
    return c.json(await renameFile(c.env.DB, c.get("user"), id, name), 200);
  });
  app.openapi(renameFolderRoute, async (c) => {
    const { id } = c.req.valid("param");
    const { name } = c.req.valid("json");
    return c.json(await renameFolder(c.env.DB, c.get("user"), id, name), 200);
  });
  app.openapi(moveItemsRoute, async (c) =>
    c.json(
      {
        results: await moveItems(c.env.DB, c.get("user"), c.req.valid("json")),
      },
      200,
    ),
  );
  app.openapi(trashItemsRoute, async (c) =>
    c.json(
      {
        results: await trashItems(
          c.env.DB,
          c.get("user"),
          c.req.valid("json").items,
        ),
      },
      200,
    ),
  );
  app.openapi(restoreItemsRoute, async (c) =>
    c.json(
      {
        results: await restoreItems(
          c.env.DB,
          c.get("user"),
          c.req.valid("json").items,
        ),
      },
      200,
    ),
  );
  app.openapi(deleteItemsRoute, async (c) => {
    const results = await deleteItems(
      c.env.DB,
      c.get("user"),
      c.req.valid("json").items,
    );
    // Small deletes free their space now; the hourly job does the rest.
    c.executionCtx.waitUntil(purgeTrash(c.env.DB, Date.now()));
    return c.json({ results }, 200);
  });
}
