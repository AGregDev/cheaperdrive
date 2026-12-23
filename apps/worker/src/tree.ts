/**
 * The folder tree (ADR 0019, "Folder tree"): who may see a folder, its
 * breadcrumbs, and which names are free in it.
 *
 * Access is decided by walking up from the folder with a recursive CTE. In
 * slice 2 only the owner of the root sees a folder; shared folders
 * (`folder_members`, slice 7) plug into {@link roleFor}. A folder the user may
 * not see is reported exactly like a missing one, so routes answer 404.
 */
import type { Breadcrumb, ConflictPolicy } from "@cheaperdrive/api";
import { z } from "zod";
import { allRows, type Db } from "./db";
import { nameKey, nameProblem, numberedName } from "./names";

/** Most levels walked up from a folder (ADR 0019). */
export const MAX_TREE_DEPTH = 64;

/** Candidates tried per query when looking for a free numbered name. */
const RENAME_BATCH = 100;
/** Most numbered names tried before giving up with `name_conflict`. */
export const MAX_RENAME_CANDIDATES = 500;

/** What a user may do in a folder. Slice 7 adds `viewer` and `editor`. */
export type FolderRole = "owner";

/** A folder the user may see, with its path. */
export interface FolderAccess {
  folder: { id: string; name: string; parentId: string | null };
  /** From the root down to this folder, both included. */
  breadcrumbs: Breadcrumb[];
  role: FolderRole;
}

const ChainRow = z.object({
  id: z.string(),
  parent_id: z.string().nullable(),
  name: z.string(),
  owner_id: z.string(),
  trashed_at: z.number().nullable(),
  depth: z.number(),
});
type ChainRow = z.infer<typeof ChainRow>;

/**
 * The user's role from the chain of folders, root first. Slice 7 adds a
 * lookup of `folder_members` on every folder of the chain (highest role wins).
 */
function roleFor(
  chain: readonly ChainRow[],
  userId: string,
): FolderRole | undefined {
  return chain[0]?.owner_id === userId ? "owner" : undefined;
}

/**
 * The folder and its breadcrumbs when the folder is live and `userId` may
 * see it; `undefined` when it is missing, trashed, deeper than
 * {@link MAX_TREE_DEPTH} below its root, or not the user's.
 */
export async function folderAccess(
  db: Db,
  userId: string,
  folderId: string,
): Promise<FolderAccess | undefined> {
  const chain = await allRows(
    ChainRow,
    db
      .prepare(
        `WITH RECURSIVE up (id, parent_id, name, owner_id, trashed_at, depth) AS (
           SELECT id, parent_id, name, owner_id, trashed_at, 0 FROM folders WHERE id = ?1
           UNION ALL
           SELECT f.id, f.parent_id, f.name, f.owner_id, f.trashed_at, up.depth + 1
           FROM folders f JOIN up ON f.id = up.parent_id
           WHERE up.depth < ?2
         )
         SELECT id, parent_id, name, owner_id, trashed_at, depth FROM up
         ORDER BY depth DESC`,
      )
      .bind(folderId, MAX_TREE_DEPTH),
  );
  const root = chain[0];
  const target = chain.at(-1);
  // A folder under one in the trash counts as trashed too, whatever its own
  // row says: a share link must not reach it.
  if (
    root === undefined ||
    target === undefined ||
    root.parent_id !== null ||
    chain.some((row) => row.trashed_at !== null)
  ) {
    return undefined;
  }
  const role = roleFor(chain, userId);
  if (role === undefined) {
    return undefined;
  }
  return {
    folder: { id: target.id, name: target.name, parentId: target.parent_id },
    breadcrumbs: chain.map((row) => ({ id: row.id, name: row.name })),
    role,
  };
}

/**
 * SQL that is true when the folder whose id is `folder` exists and neither it
 * nor a folder above it is in the trash. Put it in the statement that writes
 * into the folder: {@link folderAccess} ran earlier, and another request may
 * have trashed the folder since. `folder` is SQL, never user input.
 */
export function liveFolderSql(folder: string): string {
  return `EXISTS (SELECT 1 FROM folders WHERE id = ${folder})
    AND NOT EXISTS (
      WITH RECURSIVE above (parent_id, trashed_at) AS (
        SELECT l.parent_id, l.trashed_at FROM folders l WHERE l.id = ${folder}
        UNION ALL
        SELECT l.parent_id, l.trashed_at FROM above JOIN folders l ON l.id = above.parent_id
        LIMIT ${String(MAX_TREE_DEPTH + 1)})
      SELECT 1 FROM above WHERE trashed_at IS NOT NULL)`;
}

const KeyRow = z.object({ name_key: z.string() });

/** The subset of `keys` held by a live file or folder directly in `folderId`. */
export async function takenNameKeys(
  db: Db,
  folderId: string,
  keys: readonly string[],
): Promise<Set<string>> {
  const taken = await allRows(
    KeyRow,
    db
      .prepare(
        `SELECT value AS name_key FROM json_each(?1)
         WHERE value IN (SELECT name_key FROM files
                         WHERE folder_id = ?2 AND trashed_at IS NULL)
            OR value IN (SELECT name_key FROM folders
                         WHERE parent_id = ?2 AND trashed_at IS NULL)`,
      )
      .bind(JSON.stringify(keys), folderId),
  );
  return new Set(taken.map((row) => row.name_key));
}

/**
 * The name to store for `name` in `folderId`: `name` itself when it is free;
 * with `rename`, the first free `base (n).ext` from n = 2; `undefined` when
 * the name is taken and the policy is `fail`, or no numbered name is free
 * within {@link MAX_RENAME_CANDIDATES}.
 */
export async function resolveName(
  db: Db,
  folderId: string,
  name: string,
  policy: ConflictPolicy,
): Promise<string | undefined> {
  const key = nameKey(name);
  if (!(await takenNameKeys(db, folderId, [key])).has(key)) {
    return name;
  }
  if (policy === "fail") {
    return undefined;
  }
  for (
    let start = 2;
    start < 2 + MAX_RENAME_CANDIDATES;
    start += RENAME_BATCH
  ) {
    const candidates = Array.from({ length: RENAME_BATCH }, (_, index) =>
      numberedName(name, start + index),
    ).filter((candidate) => nameProblem(candidate) === undefined);
    const taken = await takenNameKeys(db, folderId, candidates.map(nameKey));
    const free = candidates.find((candidate) => !taken.has(nameKey(candidate)));
    if (free !== undefined) {
      return free;
    }
  }
  return undefined;
}
