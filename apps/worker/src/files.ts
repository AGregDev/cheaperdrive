/**
 * File routes: metadata and the raw download (ADR 0018,
 * docs/architecture.md "Download and preview").
 *
 * Raw responses always download as an attachment, run sandboxed with no
 * sources allowed, and are never sniffed, so an uploaded HTML or SVG file
 * cannot run script in the app's origin. Bodies stream from storage; one
 * byte range is honoured, decided from the size stored in D1.
 */
import type { Breadcrumb, FileEntry } from "@cheaperdrive/api";
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { z as zod } from "zod";
import { firstRow, type Db } from "./db";
import { ApiError, errorBody } from "./errors";
import { fileEntry } from "./folders";
import {
  commonErrors,
  errorContent,
  userSecurity,
  type AppEnv,
  type RouteOptions,
} from "./routing";
import { BinarySchema, FileEntrySchema, IdParamsSchema } from "./schemas";
import type { StorageProvider } from "./storages";
import { folderAccess } from "./tree";

/** The `Content-Security-Policy` of every raw file response (ADR 0018). */
export const RAW_CSP = "sandbox; default-src 'none'";

const FileRow = zod.object({
  id: zod.string(),
  folder_id: zod.string(),
  name: zod.string(),
  size: zod.number(),
  mime_type: zod.string(),
  blake3: zod.string(),
  created_at: zod.number(),
  updated_at: zod.number(),
  version_id: zod.string(),
  object_key: zod.string(),
  version_size: zod.number(),
  version_mime_type: zod.string(),
  storage_id: zod.string(),
});

/** A live file the user may see, with its current version. */
export interface FileAccess {
  file: FileEntry;
  /** From the root down to the file's folder, both included. */
  breadcrumbs: Breadcrumb[];
  version: {
    id: string;
    objectKey: string;
    /** The storage that holds the object. */
    storageId: string;
    size: number;
    mimeType: string;
  };
}

/**
 * The live file and its current version when `userId` may see its folder;
 * `undefined` otherwise.
 */
export async function fileAccess(
  db: Db,
  userId: string,
  fileId: string,
): Promise<FileAccess | undefined> {
  const row = await firstRow(
    FileRow,
    db
      .prepare(
        `SELECT f.id, f.folder_id, f.name, f.size, f.mime_type, f.blake3, f.created_at,
           f.updated_at, v.id AS version_id, v.object_key, v.size AS version_size,
           v.mime_type AS version_mime_type, v.storage_id
         FROM files f JOIN versions v ON v.id = f.current_version_id
         WHERE f.id = ?1 AND f.trashed_at IS NULL`,
      )
      .bind(fileId),
  );
  if (row === undefined) {
    return undefined;
  }
  const folder = await folderAccess(db, userId, row.folder_id);
  if (folder === undefined) {
    return undefined;
  }
  return {
    file: fileEntry(row),
    breadcrumbs: folder.breadcrumbs,
    version: {
      id: row.version_id,
      objectKey: row.object_key,
      storageId: row.storage_id,
      size: row.version_size,
      mimeType: row.version_mime_type,
    },
  };
}

/** What a `Range` header asks for, against an object of known size. */
export type RangeRequest =
  | { kind: "full" }
  | { kind: "partial"; start: number; end: number }
  | { kind: "unsatisfiable" };

/**
 * Reads one `bytes=a-b`, `bytes=a-` or `bytes=-n` range against `size`.
 * Several ranges, other units or a malformed header give the full body (a
 * server may ignore `Range`). A range starting at or after the end, or a
 * suffix of 0 bytes or of an empty file, is unsatisfiable.
 */
export function parseRange(
  header: string | undefined,
  size: number,
): RangeRequest {
  if (header === undefined) {
    return { kind: "full" };
  }
  const match = /^bytes=([0-9]*)-([0-9]*)$/u.exec(header.trim());
  const first = match?.[1];
  const last = match?.[2];
  if (
    first === undefined ||
    last === undefined ||
    (first === "" && last === "")
  ) {
    return { kind: "full" };
  }
  if (first === "") {
    const suffix = Number(last);
    if (suffix === 0 || size === 0) {
      return { kind: "unsatisfiable" };
    }
    return {
      kind: "partial",
      start: Math.max(0, size - suffix),
      end: size - 1,
    };
  }
  const start = Number(first);
  const end = last === "" ? Number.POSITIVE_INFINITY : Number(last);
  if (end < start) {
    return { kind: "full" };
  }
  if (start >= size) {
    return { kind: "unsatisfiable" };
  }
  return { kind: "partial", start, end: Math.min(end, size - 1) };
}

/** True when an `If-None-Match` header matches `etag` (weak comparison, `*` included). */
export function etagMatches(header: string | undefined, etag: string): boolean {
  if (header === undefined) {
    return false;
  }
  return header
    .split(",")
    .map((item) => item.trim().replace(/^W\//u, ""))
    .some((item) => item === "*" || item === etag);
}

/** Characters RFC 8187 allows unescaped in `filename*` (attr-char). */
const ATTR_CHAR = /^[A-Za-z0-9!#$&+\-.^_`|~]$/u;

/**
 * `Content-Disposition: attachment` with an ASCII `filename` fallback (every
 * character outside printable ASCII, and `"`, `\` and `%`, become `_`) and
 * the exact name in `filename*` as percent-encoded UTF-8 (RFC 6266, 8187).
 */
export function contentDisposition(name: string): string {
  const fallback = Array.from(name, (char) => {
    const code = char.codePointAt(0) ?? 0;
    return code < 0x20 ||
      code > 0x7e ||
      char === '"' ||
      char === "\\" ||
      char === "%"
      ? "_"
      : char;
  }).join("");
  const encoded = Array.from(new TextEncoder().encode(name), (byte) => {
    const char = String.fromCharCode(byte);
    return ATTR_CHAR.test(char)
      ? char
      : `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
  }).join("");
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

/** The headers every raw response of this version carries. */
function rawHeaders(access: FileAccess): Headers {
  return new Headers({
    "Content-Type": access.version.mimeType,
    "Accept-Ranges": "bytes",
    ETag: `"${access.version.id}"`,
    "Cache-Control": "private, no-cache",
    "Content-Disposition": contentDisposition(access.file.name),
    "Content-Security-Policy": RAW_CSP,
    "X-Content-Type-Options": "nosniff",
  });
}

/**
 * The raw response for a file: 304 when `If-None-Match` matches, 416 for an
 * unsatisfiable range, 206 for one range, else 200. `head` skips storage.
 */
export async function rawResponse(
  access: FileAccess,
  request: {
    method: string;
    range: string | undefined;
    ifNoneMatch: string | undefined;
  },
  storages: StorageProvider,
): Promise<Response> {
  const headers = rawHeaders(access);
  const { size } = access.version;
  if (etagMatches(request.ifNoneMatch, `"${access.version.id}"`)) {
    return new Response(null, { status: 304, headers });
  }
  const range = parseRange(request.range, size);
  if (range.kind === "unsatisfiable") {
    return Response.json(errorBody("range_not_satisfiable"), {
      status: 416,
      headers: { "Content-Range": `bytes */${String(size)}` },
    });
  }
  const status = range.kind === "partial" ? 206 : 200;
  const byteRange =
    range.kind === "partial"
      ? { offset: range.start, length: range.end - range.start + 1 }
      : undefined;
  headers.set("Content-Length", String(byteRange?.length ?? size));
  if (range.kind === "partial") {
    headers.set(
      "Content-Range",
      `bytes ${String(range.start)}-${String(range.end)}/${String(size)}`,
    );
  }
  if (request.method === "HEAD") {
    return new Response(null, { status, headers });
  }
  const storage = await storages.byId(access.version.storageId);
  const object = await storage.get(access.version.objectKey, byteRange);
  if (object === null) {
    throw new Error("files: the current version's object is missing");
  }
  return new Response(object.body, { status, headers });
}

const getFileRoute = createRoute({
  method: "get",
  path: "/api/files/{id}",
  summary: "Read a file's metadata",
  security: userSecurity,
  request: { params: IdParamsSchema },
  responses: {
    200: {
      description: "The file.",
      content: { "application/json": { schema: FileEntrySchema } },
    },
    400: errorContent("`invalid_request`: a malformed file id."),
    404: errorContent(
      "`not_found`: no such live file, or one this user may not see.",
    ),
    ...commonErrors(false),
  },
});

const rawFileRoute = createRoute({
  method: "get",
  path: "/api/files/{id}/raw",
  summary: "Download a file",
  description:
    "Streams the current version as an attachment, sandboxed and never sniffed. One byte range is honoured (`bytes=a-b`, `bytes=a-` or `bytes=-n`); several ranges get the whole file. `HEAD` sends the same headers without a body.",
  security: userSecurity,
  request: {
    params: IdParamsSchema,
    headers: z.object({
      range: z.string().optional().openapi({
        description: "One byte range, for example `bytes=0-1023`.",
      }),
      "if-none-match": z
        .string()
        .optional()
        .openapi({ description: "The ETag from an earlier response." }),
    }),
  },
  responses: {
    200: {
      description: "The whole file.",
      content: { "application/octet-stream": { schema: BinarySchema } },
    },
    206: {
      description: "The requested range, with `Content-Range`.",
      content: { "application/octet-stream": { schema: BinarySchema } },
    },
    304: { description: "`If-None-Match` matches the current version." },
    400: errorContent("`invalid_request`: a malformed file id."),
    404: errorContent(
      "`not_found`: no such live file, or one this user may not see.",
    ),
    416: errorContent(
      "`range_not_satisfiable`: the range lies outside the file; `Content-Range` gives the size.",
    ),
    ...commonErrors(false),
  },
});

/** Adds the file routes to `app`. */
export function registerFileRoutes(
  app: OpenAPIHono<AppEnv>,
  options: RouteOptions,
): void {
  app.openapi(getFileRoute, async (c) => {
    const { id } = c.req.valid("param");
    const access = await fileAccess(c.env.DB, c.get("user").id, id);
    if (access === undefined) {
      throw new ApiError("not_found");
    }
    return c.json(access.file, 200);
  });

  // Hono answers HEAD with this GET handler and drops the body;
  // `c.req.method` stays HEAD, so storage is not read.
  app.openapi(rawFileRoute, async (c) => {
    const { id } = c.req.valid("param");
    const access = await fileAccess(c.env.DB, c.get("user").id, id);
    if (access === undefined) {
      throw new ApiError("not_found");
    }
    return rawResponse(
      access,
      {
        method: c.req.method,
        range: c.req.header("Range"),
        ifNoneMatch: c.req.header("If-None-Match"),
      },
      options.storage(c.env),
    );
  });
}
