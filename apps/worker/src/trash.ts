/**
 * The trash (ADR 0008, ADR 0023): list it, empty it, and the job that deletes
 * for good what has been in it long enough.
 *
 * `trashed_at` on an item is its mark. The mark nearest to a file, on itself
 * or on a folder above it, decides when the file goes. So a file trashed on
 * its own keeps its own 30 days, also when the folder around it goes sooner.
 * A mark of 0 means "delete for good now"; such items show nowhere.
 */
import { TrashList, TRASH_PAGE_SIZE } from "@cheaperdrive/api";
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { z as zod } from "zod";
import { allRows, firstRow, type Db } from "./db";
import { ApiError } from "./errors";
import {
  commonErrors,
  errorContent,
  userSecurity,
  type AppEnv,
} from "./routing";
import { EmptyTrashRequestSchema, TrashListSchema } from "./schemas";
import { MAX_TREE_DEPTH } from "./tree";
import type { CurrentUser } from "./users";
import { uuidv7 } from "./uuid";

const DAY_MS = 24 * 60 * 60 * 1000;

/** SQL for the newest mark whose time in the trash is over, at the time `now`. */
export function TRASH_CUTOFF_SQL(now: string): string {
  return `(${now} - (SELECT trash_days FROM retention_settings WHERE id = 1) * ${String(DAY_MS)})`;
}

const TrashRow = zod.object({
  kind: zod.enum(["file", "folder"]),
  id: zod.string(),
  name: zod.string(),
  size: zod.number().nullable(),
  trashed_at: zod.number(),
  parent_id: zod.string(),
  parent_name: zod.string(),
  /** 1 when the old folder, or one above it, is in the trash. */
  parent_trashed: zod.number(),
});

/** Where a page of the trash ended: the last entry's time and id. */
interface TrashCursor {
  at: number;
  id: string;
}

function decodeTrashCursor(text: string): TrashCursor | undefined {
  const match = /^([0-9]{1,15})\.([0-9a-f-]{36})$/u.exec(text);
  return match?.[1] === undefined || match[2] === undefined
    ? undefined
    : { at: Number(match[1]), id: match[2] };
}

/**
 * One page of what `user` has in the trash, newest first. `+owner_id` keeps
 * SQLite on the small index of trashed rows, not the one of all their files.
 */
export async function listTrash(
  db: Db,
  user: CurrentUser,
  after: TrashCursor | undefined,
  pageSize: number = TRASH_PAGE_SIZE,
  now: number = Date.now(),
): Promise<TrashList> {
  const settings = await firstRow(
    zod.object({ trash_days: zod.number() }),
    db.prepare("SELECT trash_days FROM retention_settings WHERE id = 1"),
  );
  const trashDays = settings?.trash_days ?? 30;
  const found = await allRows(
    TrashRow,
    db
      .prepare(
        `WITH RECURSIVE
         trash (kind, id, name, size, trashed_at, parent_id) AS (
           SELECT * FROM (
             SELECT 'file', id, name, size, trashed_at, folder_id FROM files
             WHERE trash_root_id IS NOT NULL AND +owner_id = ?1
             UNION ALL
             SELECT 'folder', id, name, NULL, trashed_at, parent_id FROM folders
             WHERE trash_root_id IS NOT NULL AND +owner_id = ?1)
           WHERE trashed_at > ?2 AND (?3 IS NULL OR (trashed_at, id) < (?3, ?4))
           ORDER BY trashed_at DESC, id DESC LIMIT ?5),
         up (item, id, trashed, depth) AS (
           SELECT t.id, t.parent_id, 0, 0 FROM trash t
           UNION ALL
           SELECT up.item, f.parent_id, f.trashed_at IS NOT NULL, up.depth + 1
           FROM up JOIN folders f ON f.id = up.id WHERE up.depth <= ?6)
         SELECT t.kind, t.id, t.name, t.size, t.trashed_at, t.parent_id,
           p.name AS parent_name,
           (SELECT max(trashed) FROM up WHERE up.item = t.id) AS parent_trashed
         FROM trash t JOIN folders p ON p.id = t.parent_id
         ORDER BY t.trashed_at DESC, t.id DESC`,
      )
      .bind(
        user.id,
        now - trashDays * DAY_MS,
        after?.at ?? null,
        after?.id ?? null,
        pageSize + 1,
        MAX_TREE_DEPTH,
      ),
  );
  const page = found.slice(0, pageSize);
  const last = page.at(-1);
  return TrashList.parse({
    items: page.map((row) => ({
      kind: row.kind,
      id: row.id,
      name: row.name,
      size: row.size,
      trashedAt: row.trashed_at,
      deleteAfter: row.trashed_at + trashDays * DAY_MS,
      restoreTo:
        row.parent_trashed === 1
          ? user.homeFolder
          : { id: row.parent_id, name: row.parent_name },
    })),
    trashDays,
    nextCursor:
      found.length > pageSize && last !== undefined
        ? `${String(last.trashed_at)}.${last.id}`
        : null,
  });
}

/** Deletes for good everything `user` trashed up to `trashedUpTo`. */
export async function emptyTrash(
  db: Db,
  user: CurrentUser,
  trashedUpTo: number,
  now: number = Date.now(),
): Promise<void> {
  const expire = (table: "files" | "folders") =>
    db
      .prepare(
        `UPDATE ${table} SET trashed_at = 0
         WHERE trash_root_id IS NOT NULL AND +owner_id = ?1
           AND trashed_at > 0 AND trashed_at <= ?2`,
      )
      .bind(user.id, trashedUpTo);
  await db.batch([
    expire("files"),
    expire("folders"),
    db
      .prepare(
        `INSERT INTO activity_events (id, at, actor_user_id, action, details)
         VALUES (?1, ?2, ?3, 'trash.empty', json_object('trashedUpTo', ?4))`,
      )
      .bind(uuidv7(now), now, user.id, trashedUpTo),
  ]);
}

/**
 * Files deleted per run. Each costs about 15 of the 100,000 rows that Workers
 * Free may write in a day, so a full day of hourly runs uses a third of them.
 */
export const PURGE_BATCH = 100;
/** Folders deleted per pass. */
const FOLDER_BATCH = 100;
/** Passes per run; each deletes the folders that have become empty. */
const FOLDER_PASSES = 3;
/** The most D1 statements in one {@link purgeTrash}. */
export const PURGE_CALLS = 2 + 5 + FOLDER_PASSES;

/** What {@link purgeTrash} did. */
export interface PurgeResult {
  files: number;
  folders: number;
}

/** The folders whose time is over, with what is in them down to the next mark. */
const DUE_FOLDERS = `due_folders (id) AS (
  SELECT id FROM folders
  WHERE trash_root_id IS NOT NULL AND trashed_at <= ?1
  UNION ALL
  SELECT f.id FROM folders f JOIN due_folders d ON f.parent_id = d.id
  WHERE f.trashed_at IS NULL)`;

/**
 * The files among the ids in `?2` that must go: those whose nearest mark is
 * old enough. Every deleting statement asks this again inside the transaction,
 * so a file restored a moment ago stays.
 */
const DUE_FILES = `WITH RECURSIVE walk (file_id, folder_id, mark) AS (
    SELECT f.id, f.folder_id, f.trashed_at
    FROM json_each(?2) j JOIN files f ON f.id = j.value
    UNION ALL
    SELECT walk.file_id, p.parent_id, p.trashed_at
    FROM walk JOIN folders p ON p.id = walk.folder_id WHERE walk.mark IS NULL)
  SELECT file_id FROM walk WHERE mark <= ?1`;

/**
 * Deletes for good up to {@link PURGE_BATCH} files whose time in the trash is
 * over, then folders that are empty. The object keys go to `object_deletions`,
 * with old copies that a move between buckets left, and the storage space goes
 * back to the owner. Safe to run twice at once: each batch is a transaction.
 */
export async function purgeTrash(db: Db, now: number): Promise<PurgeResult> {
  const settings = await firstRow(
    zod.object({ cutoff: zod.number() }),
    db.prepare(`SELECT ${TRASH_CUTOFF_SQL("?1")} AS cutoff`).bind(now),
  );
  if (settings === undefined) {
    return { files: 0, folders: 0 };
  }
  const { cutoff } = settings;
  const found = await allRows(
    zod.object({ id: zod.string() }),
    db
      .prepare(
        `WITH RECURSIVE ${DUE_FOLDERS}
         SELECT id FROM files WHERE trash_root_id IS NOT NULL AND trashed_at <= ?1
         UNION ALL
         SELECT f.id FROM due_folders d CROSS JOIN files f ON f.folder_id = d.id
         WHERE f.trashed_at IS NULL
         LIMIT ?2`,
      )
      .bind(cutoff, PURGE_BATCH),
  );
  let files = 0;
  if (found.length > 0) {
    const ids = JSON.stringify(found.map((row) => row.id));
    const results = await db.batch([
      // An old copy waits for the move job's checks, which are about a file
      // that lives on. This one does not.
      db
        .prepare(
          `UPDATE object_deletions SET moved = 0, queued_at = ?3
           WHERE moved = 1 AND object_key IN (
             SELECT object_key FROM versions WHERE file_id IN (${DUE_FILES}))`,
        )
        .bind(cutoff, ids, now),
      db
        .prepare(
          `INSERT INTO object_deletions (storage_id, object_key, queued_at)
           SELECT storage_id, object_key, ?3 FROM versions
           WHERE file_id IN (${DUE_FILES})
           ON CONFLICT (storage_id, object_key) DO UPDATE SET queued_at = ?3, moved = 0`,
        )
        .bind(cutoff, ids, now),
      db
        .prepare(
          `UPDATE users SET bytes_used = max(0, bytes_used - gone.bytes)
           FROM (SELECT f.owner_id, sum(v.size) AS bytes
             FROM versions v JOIN files f ON f.id = v.file_id
             WHERE f.id IN (${DUE_FILES}) GROUP BY f.owner_id) AS gone
           WHERE users.id = gone.owner_id`,
        )
        .bind(cutoff, ids),
      // Versions and share links go with the file (ON DELETE CASCADE).
      db
        .prepare(`DELETE FROM files WHERE id IN (${DUE_FILES}) RETURNING id`)
        .bind(cutoff, ids),
    ]);
    files = results.at(-1)?.results.length ?? 0;
  }
  // From the inside out: a folder can go once nothing is in it. An upload
  // still running into it ends first (expireUploads), or its parts would stay
  // in the bucket. A device's backup folder never goes.
  const emptied = await db.batch(
    Array.from({ length: FOLDER_PASSES }, () =>
      db
        .prepare(
          `DELETE FROM folders WHERE id IN (
             WITH RECURSIVE ${DUE_FOLDERS}
             SELECT d.id FROM due_folders d
             WHERE NOT EXISTS (SELECT 1 FROM folders WHERE parent_id = d.id)
               AND NOT EXISTS (SELECT 1 FROM files WHERE folder_id = d.id)
               AND NOT EXISTS (SELECT 1 FROM upload_sessions
                 WHERE folder_id = d.id AND status = 'active')
               AND NOT EXISTS (SELECT 1 FROM devices WHERE target_folder_id = d.id)
             LIMIT ?2)
           RETURNING id`,
        )
        .bind(cutoff, FOLDER_BATCH),
    ),
  );
  const folders = emptied.reduce((sum, pass) => sum + pass.results.length, 0);
  if (files + folders > 0) {
    console.log(
      `trash: deleted ${String(files)} file(s) and ${String(folders)} folder(s) for good`,
    );
  }
  return { files, folders };
}

const listTrashRoute = createRoute({
  method: "get",
  path: "/api/trash",
  summary: "List the trash",
  description:
    "What this user put in the trash, newest first. A folder is one entry; what is inside it is not listed.",
  security: userSecurity,
  request: {
    query: z.object({
      cursor: z
        .string()
        .optional()
        .openapi({ description: "`nextCursor` from the previous page." }),
    }),
  },
  responses: {
    200: {
      description: "One page of the trash.",
      content: { "application/json": { schema: TrashListSchema } },
    },
    400: errorContent("`invalid_request`: a malformed cursor."),
    ...commonErrors(false),
  },
});

const emptyTrashRoute = createRoute({
  method: "post",
  path: "/api/trash/empty",
  summary: "Empty the trash",
  description:
    "Deletes for good everything this user trashed up to `trashedUpTo`. This cannot be undone. The items are gone at once; their space is freed in the background.",
  security: userSecurity,
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: EmptyTrashRequestSchema } },
    },
  },
  responses: {
    204: { description: "The trash is empty." },
    400: errorContent("`invalid_request`: the body is not valid."),
    ...commonErrors(true),
  },
});

/** Adds the trash routes to `app`. */
export function registerTrashRoutes(app: OpenAPIHono<AppEnv>): void {
  app.openapi(listTrashRoute, async (c) => {
    const { cursor } = c.req.valid("query");
    const after = cursor === undefined ? undefined : decodeTrashCursor(cursor);
    if (cursor !== undefined && after === undefined) {
      throw new ApiError("invalid_request", "The cursor is not valid.");
    }
    return c.json(await listTrash(c.env.DB, c.get("user"), after), 200);
  });
  app.openapi(emptyTrashRoute, async (c) => {
    await emptyTrash(c.env.DB, c.get("user"), c.req.valid("json").trashedUpTo);
    c.executionCtx.waitUntil(purgeTrash(c.env.DB, Date.now()));
    return c.body(null, 204);
  });
}
