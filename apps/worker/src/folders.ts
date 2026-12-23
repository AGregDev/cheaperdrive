/**
 * Folder routes: list a folder page by page, and create a folder.
 *
 * A listing shows live items only: folders first, then files, each ordered
 * by `name_key`, then `id`. The cursor is opaque to clients: base64url JSON
 * of the last entry's kind, name key and id.
 */
import {
  FileEntry,
  FolderEntry,
  FolderListing,
  CreatedFolder,
} from "@cheaperdrive/api";
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { z as zod } from "zod";
import { allRows, isNameConflict, type Db } from "./db";
import { ApiError } from "./errors";
import { nameKey } from "./names";
import {
  commonErrors,
  errorContent,
  userSecurity,
  type AppEnv,
  type RouteOptions,
} from "./routing";
import {
  CreatedFolderSchema,
  CreateFolderRequestSchema,
  FolderListingSchema,
  IdParamsSchema,
} from "./schemas";
import { folderAccess, MAX_TREE_DEPTH } from "./tree";
import { uuidv7 } from "./uuid";

/** Where a listing page ended: the last entry returned. */
export const ListingCursor = zod.object({
  kind: zod.enum(["folder", "file"]),
  key: zod.string(),
  id: zod.uuid(),
});
/** A parsed {@link ListingCursor}. */
export type ListingCursor = zod.infer<typeof ListingCursor>;

/** Encodes bytes as base64url without padding. */
export function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/u, "");
}

/** Encodes a cursor as base64url JSON. */
export function encodeCursor(cursor: ListingCursor): string {
  return toBase64Url(new TextEncoder().encode(JSON.stringify(cursor)));
}

/** Decodes a cursor from {@link encodeCursor}; `undefined` for anything else. */
export function decodeCursor(text: string): ListingCursor | undefined {
  if (!/^[A-Za-z0-9_-]+$/u.test(text)) {
    return undefined;
  }
  try {
    const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    const json: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes),
    );
    const parsed = ListingCursor.safeParse(json);
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

const FolderRow = zod.object({
  id: zod.string(),
  name: zod.string(),
  name_key: zod.string(),
  created_at: zod.number(),
  updated_at: zod.number(),
});

const FileRow = zod.object({
  id: zod.string(),
  folder_id: zod.string(),
  name: zod.string(),
  name_key: zod.string(),
  size: zod.number(),
  mime_type: zod.string(),
  blake3: zod.string(),
  created_at: zod.number(),
  updated_at: zod.number(),
});
type FileRow = zod.infer<typeof FileRow>;

/** Maps a `files` row to the API's {@link FileEntry}. */
export function fileEntry(row: Omit<FileRow, "name_key">): FileEntry {
  return FileEntry.parse({
    id: row.id,
    folderId: row.folder_id,
    name: row.name,
    size: row.size,
    mimeType: row.mime_type,
    blake3: row.blake3,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

/**
 * `(name_key, id) > (cursor)` when `after` is set, else every row. The first
 * condition lets SQLite start at the cursor in the index: without it every
 * page reads the folder from its first row, and D1 counts each row read.
 */
const AFTER =
  "name_key >= ifnull(?2, '') AND (?2 IS NULL OR (name_key, id) > (?2, ?3))";

/**
 * One page of sub-folders. `ifnull(parent_id, '')` is the expression in the
 * `folders_live_name` index, which also gives the order.
 */
export const FOLDER_PAGE_SQL = `SELECT id, name, name_key, created_at, updated_at FROM folders
  WHERE ifnull(parent_id, '') = ?1 AND trashed_at IS NULL AND ${AFTER}
  ORDER BY name_key, id LIMIT ?4`;

/** One page of files, from the `files_live_name` index. */
export const FILE_PAGE_SQL = `SELECT id, folder_id, name, name_key, size, mime_type, blake3, created_at, updated_at
  FROM files
  WHERE folder_id = ?1 AND trashed_at IS NULL AND ${AFTER}
  ORDER BY name_key, id LIMIT ?4`;

async function folderPage(
  db: Db,
  folderId: string,
  after: ListingCursor | undefined,
  limit: number,
) {
  return allRows(
    FolderRow,
    db
      .prepare(FOLDER_PAGE_SQL)
      .bind(folderId, after?.key ?? null, after?.id ?? null, limit),
  );
}

async function filePage(
  db: Db,
  folderId: string,
  after: ListingCursor | undefined,
  limit: number,
) {
  return allRows(
    FileRow,
    db
      .prepare(FILE_PAGE_SQL)
      .bind(folderId, after?.key ?? null, after?.id ?? null, limit),
  );
}

/**
 * One page of the live folders and files in `folderId`, after `cursor`.
 * Reads one row more than it returns to know whether another page exists.
 */
export async function listFolder(
  db: Db,
  folderId: string,
  cursor: ListingCursor | undefined,
  pageSize: number,
): Promise<{
  folders: FolderEntry[];
  files: FileEntry[];
  nextCursor: string | null;
}> {
  let folders: zod.infer<typeof FolderRow>[] = [];
  if (cursor === undefined || cursor.kind === "folder") {
    folders = await folderPage(db, folderId, cursor, pageSize + 1);
    if (folders.length > pageSize) {
      folders = folders.slice(0, pageSize);
      const last = folders.at(-1);
      return {
        folders: folders.map(folderEntry),
        files: [],
        nextCursor:
          last === undefined
            ? null
            : encodeCursor({ kind: "folder", key: last.name_key, id: last.id }),
      };
    }
  }
  const room = pageSize - folders.length;
  const fileCursor = cursor?.kind === "file" ? cursor : undefined;
  let files = await filePage(db, folderId, fileCursor, room + 1);
  let nextCursor: string | null = null;
  if (files.length > room) {
    files = files.slice(0, room);
    const lastFile = files.at(-1);
    const lastFolder = folders.at(-1);
    if (lastFile !== undefined) {
      nextCursor = encodeCursor({
        kind: "file",
        key: lastFile.name_key,
        id: lastFile.id,
      });
    } else if (lastFolder !== undefined) {
      nextCursor = encodeCursor({
        kind: "folder",
        key: lastFolder.name_key,
        id: lastFolder.id,
      });
    }
  }
  return {
    folders: folders.map(folderEntry),
    files: files.map(fileEntry),
    nextCursor,
  };
}

function folderEntry(row: zod.infer<typeof FolderRow>): FolderEntry {
  return FolderEntry.parse({
    id: row.id,
    name: row.name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

/**
 * Creates a folder named `name` (stored in NFC) in `parentId`, with a
 * `folder.create` activity event, in one batch. Throws {@link ApiError}
 * `not_found` when the parent is gone and `name_conflict` when the name is
 * taken.
 */
export async function createFolder(
  db: Db,
  userId: string,
  parentId: string,
  name: string,
  now: number = Date.now(),
): Promise<CreatedFolder> {
  const nfc = name.normalize("NFC");
  const id = uuidv7(now);
  let changes: number;
  try {
    const [inserted] = await db.batch([
      db
        .prepare(
          `INSERT INTO folders (id, parent_id, owner_id, name, name_key, created_at, created_by, updated_at)
           SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?3, ?6
           WHERE EXISTS (SELECT 1 FROM folders WHERE id = ?2 AND trashed_at IS NULL)
           RETURNING id`,
        )
        .bind(id, parentId, userId, nfc, nameKey(nfc), now),
      db
        .prepare(
          `INSERT INTO activity_events (id, at, actor_user_id, action, target_kind, target_id, details)
           SELECT ?1, ?2, ?3, 'folder.create', 'folder', ?4,
             json_object('name', ?5, 'parentId', ?6)
           WHERE EXISTS (SELECT 1 FROM folders WHERE id = ?4)`,
        )
        .bind(uuidv7(now), now, userId, id, nfc, parentId),
    ]);
    // RETURNING, because `meta.changes` also counts the FTS trigger's rows.
    changes = inserted?.results.length ?? 0;
  } catch (error) {
    if (isNameConflict(error, "folders_live_name")) {
      throw new ApiError("name_conflict");
    }
    throw error;
  }
  if (changes !== 1) {
    throw new ApiError("not_found");
  }
  return CreatedFolder.parse({
    id,
    parentId,
    name: nfc,
    createdAt: now,
    updatedAt: now,
  });
}

const listFolderRoute = createRoute({
  method: "get",
  path: "/api/folders/{id}",
  summary: "List a folder",
  description:
    "One page of the folder's live items: folders first, then files, each sorted by name key. Pass `nextCursor` back as `cursor` for the next page.",
  security: userSecurity,
  request: {
    params: IdParamsSchema,
    query: z.object({
      cursor: z
        .string()
        .optional()
        .openapi({ description: "`nextCursor` from the previous page." }),
    }),
  },
  responses: {
    200: {
      description: "One page of the folder.",
      content: { "application/json": { schema: FolderListingSchema } },
    },
    400: errorContent("`invalid_request`: a malformed folder id or cursor."),
    404: errorContent(
      "`not_found`: no such live folder, or one this user may not see.",
    ),
    ...commonErrors(false),
  },
});

const createFolderRoute = createRoute({
  method: "post",
  path: "/api/folders",
  summary: "Create a folder",
  description:
    "Creates a folder in `parentId`. Names are stored in NFC and must be unique in the parent, case-insensitively, across files and folders.",
  security: userSecurity,
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: CreateFolderRequestSchema } },
    },
  },
  responses: {
    201: {
      description: "The new folder.",
      content: { "application/json": { schema: CreatedFolderSchema } },
    },
    400: errorContent(
      "`invalid_name`: the name breaks a name rule; `invalid_request`: the parent is already at the deepest level, or anything else in the body is invalid.",
    ),
    404: errorContent(
      "`not_found`: no such live parent folder, or one this user may not see.",
    ),
    409: errorContent(
      "`name_conflict`: a live file or folder in the parent has this name.",
    ),
    ...commonErrors(true),
  },
});

/** Adds the folder routes to `app`. */
export function registerFolderRoutes(
  app: OpenAPIHono<AppEnv>,
  options: RouteOptions,
): void {
  app.openapi(listFolderRoute, async (c) => {
    const { id } = c.req.valid("param");
    const { cursor: cursorText } = c.req.valid("query");
    let cursor: ListingCursor | undefined;
    if (cursorText !== undefined) {
      cursor = decodeCursor(cursorText);
      if (cursor === undefined) {
        throw new ApiError("invalid_request", "The cursor is not valid.");
      }
    }
    const db = c.env.DB;
    const access = await folderAccess(db, c.get("user").id, id);
    if (access === undefined) {
      throw new ApiError("not_found");
    }
    const page = await listFolder(db, id, cursor, options.listingPageSize);
    return c.json(
      FolderListing.parse({
        folder: access.folder,
        breadcrumbs: access.breadcrumbs,
        ...page,
      }),
      200,
    );
  });

  app.openapi(createFolderRoute, async (c) => {
    const { parentId, name } = c.req.valid("json");
    const user = c.get("user");
    const db = c.env.DB;
    const parent = await folderAccess(db, user.id, parentId);
    if (parent === undefined) {
      throw new ApiError("not_found");
    }
    // Breadcrumbs hold the root too, so their length is the parent's depth
    // plus one. A child deeper than MAX_TREE_DEPTH could never be opened.
    if (parent.breadcrumbs.length > MAX_TREE_DEPTH) {
      throw new ApiError(
        "invalid_request",
        "Folders cannot be nested this deep.",
      );
    }
    return c.json(await createFolder(db, user.id, parentId, name), 201);
  });
}
