/**
 * What somebody without an account can open with a share link (ADR 0017,
 * ADR 0022). Everything under `/s/` is here and nothing else answers there:
 *
 * - `/s/<token>`: the link itself; sets the link's cookie.
 * - `/s/v/<link>/folders/<folder>`: a folder inside a shared folder.
 * - `/s/v/<link>/files/<file>`: downloads one file.
 * - `/s/assets/<name>`: the page's stylesheet and font.
 *
 * Every request reads the link again from D1, so turning it off works at
 * once. A visitor can see what the person who made the link can see, and
 * only inside the shared file or folder. Access tokens are never read.
 */
import { Hono, type Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import fontLatin from "@fontsource-variable/schibsted-grotesk/files/schibsted-grotesk-latin-wght-normal.woff2";
import fontLatinExt from "@fontsource-variable/schibsted-grotesk/files/schibsted-grotesk-latin-ext-wght-normal.woff2";
import tokensCss from "../../web/src/design/tokens.css";
import { firstRow, type Db } from "./db";
import { fileAccess, rawResponse, type FileAccess } from "./files";
import { decodeCursor, listFolder } from "./folders";
import type { AppEnv, RouteOptions } from "./routing";
import { S3Error } from "./s3";
import { hashShareToken, SHARE_TOKEN } from "./shares";
import { StorageUnavailableError } from "./storages";
import { folderAccess, type FolderAccess } from "./tree";
import { uuidv7 } from "./uuid";
import shareCss from "./visitor.css";
import { deadLinkPage, errorPage, filePage, folderPage } from "./visitorPages";

/**
 * The `Content-Security-Policy` of the share pages: no script at all, and
 * styles and fonts from this origin only.
 */
export const VISITOR_CSP =
  "default-src 'none'; style-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** Opens of one link within this time count as one use, to save D1 writes. */
export const USE_INTERVAL_MS = 60 * 60 * 1000;

const LinkRow = z.object({
  id: z.string(),
  file_id: z.string().nullable(),
  folder_id: z.string().nullable(),
  created_by: z.string(),
  expires_at: z.number().nullable(),
  last_used_at: z.number().nullable(),
});

/** A link that works right now. */
export interface OpenLink {
  id: string;
  target: { kind: "file" | "folder"; id: string };
  /** Whose view of the files the visitor gets. */
  createdBy: string;
  expiresAt: number | null;
  lastUsedAt: number | null;
}

/**
 * The link of `token`, or `undefined` when there is none, it was turned off,
 * it expired, or the owner disabled the person who made it.
 */
export async function openLink(
  db: Db,
  token: string,
  now: number = Date.now(),
): Promise<OpenLink | undefined> {
  if (!SHARE_TOKEN.test(token)) {
    return undefined;
  }
  const row = await firstRow(
    LinkRow,
    db
      .prepare(
        `SELECT s.id, s.file_id, s.folder_id, s.created_by, s.expires_at, s.last_used_at
         FROM share_links s JOIN users u ON u.id = s.created_by
         WHERE s.token_hash = ?1 AND s.revoked_at IS NULL
           AND (s.expires_at IS NULL OR s.expires_at > ?2)
           AND u.disabled_at IS NULL`,
      )
      .bind(await hashShareToken(token), now),
  );
  if (row === undefined) {
    return undefined;
  }
  const target =
    row.file_id !== null
      ? { kind: "file" as const, id: row.file_id }
      : row.folder_id !== null
        ? { kind: "folder" as const, id: row.folder_id }
        : undefined;
  return target === undefined
    ? undefined
    : {
        id: row.id,
        target,
        createdBy: row.created_by,
        expiresAt: row.expires_at,
        lastUsedAt: row.last_used_at,
      };
}

/**
 * A folder the link opens, with its path cut off above the shared folder, so
 * a visitor never learns the names of the folders around it.
 */
export async function sharedFolder(
  db: Db,
  link: OpenLink,
  folderId: string,
): Promise<FolderAccess | undefined> {
  if (link.target.kind !== "folder") {
    return undefined;
  }
  const access = await folderAccess(db, link.createdBy, folderId);
  const start =
    access?.breadcrumbs.findIndex(({ id }) => id === link.target.id) ?? -1;
  return access === undefined || start < 0
    ? undefined
    : { ...access, breadcrumbs: access.breadcrumbs.slice(start) };
}

/** A file the link opens: the shared file, or one anywhere in the shared folder. */
export async function sharedFile(
  db: Db,
  link: OpenLink,
  fileId: string,
): Promise<FileAccess | undefined> {
  if (link.target.kind === "file" && link.target.id !== fileId) {
    return undefined;
  }
  const access = await fileAccess(db, link.createdBy, fileId);
  return link.target.kind === "file" ||
    access?.breadcrumbs.some(({ id }) => id === link.target.id) === true
    ? access
    : undefined;
}

/**
 * Records that the link was used, at most once per {@link USE_INTERVAL_MS}:
 * visitors must not be able to use up the family's D1 writes.
 */
export async function recordUse(
  db: Db,
  link: OpenLink,
  now: number = Date.now(),
): Promise<void> {
  const before = now - USE_INTERVAL_MS;
  if (link.lastUsedAt !== null && link.lastUsedAt > before) {
    return;
  }
  // The event first: both statements look at the old last_used_at.
  await db.batch([
    db
      .prepare(
        `INSERT INTO activity_events (id, at, actor_share_link_id, action, target_kind, target_id)
         SELECT ?1, ?2, id, 'share.open', 'share_link', id FROM share_links
         WHERE id = ?3 AND (last_used_at IS NULL OR last_used_at <= ?4)`,
      )
      .bind(uuidv7(now), now, link.id, before),
    db
      .prepare(
        `UPDATE share_links SET last_used_at = ?1
         WHERE id = ?2 AND (last_used_at IS NULL OR last_used_at <= ?3)`,
      )
      .bind(now, link.id, before),
  ]);
}

/** Each link has its own cookie, so two links open in two tabs both work. */
function cookieName(linkId: string): string {
  return `share_${linkId}`;
}

type VisitorContext = Context<AppEnv>;

const ASSETS = new Map<string, { type: string; body: string | ArrayBuffer }>([
  [
    "share.css",
    { type: "text/css; charset=utf-8", body: tokensCss + shareCss },
  ],
  ["font-latin.woff2", { type: "font/woff2", body: fontLatin }],
  ["font-latin-ext.woff2", { type: "font/woff2", body: fontLatinExt }],
]);

/** The app mounted at `/s`. */
export function createVisitorApp(options: RouteOptions): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use(async (c, next) => {
    await next();
    const { headers } = c.res;
    headers.set("X-Content-Type-Options", "nosniff");
    // The address of the first page is the secret: never pass it on.
    headers.set("Referrer-Policy", "no-referrer");
    headers.set("X-Robots-Tag", "noindex, nofollow");
    if (!headers.has("Cache-Control")) {
      headers.set("Cache-Control", "no-store");
    }
    if (!headers.has("Content-Security-Policy")) {
      headers.set("Content-Security-Policy", VISITOR_CSP);
    }
  });

  const used = (c: VisitorContext, link: OpenLink): void => {
    c.executionCtx.waitUntil(
      recordUse(c.env.DB, link).catch((error: unknown) => {
        console.error(
          `shares: recording a use failed: ${error instanceof Error ? error.name : "unknown"}`,
        );
      }),
    );
  };
  const dead = (c: VisitorContext) => c.html(deadLinkPage(), 404);

  /** The link named in the path, when the visitor has its cookie. */
  const linkFromCookie = async (
    c: VisitorContext,
    linkId: string,
  ): Promise<OpenLink | undefined> => {
    const token = getCookie(c, cookieName(linkId), "host");
    const link =
      token === undefined ? undefined : await openLink(c.env.DB, token);
    return link?.id === linkId ? link : undefined;
  };

  const showFolder = async (
    c: VisitorContext,
    link: OpenLink,
    folderId: string,
  ) => {
    const cursorText = c.req.query("cursor");
    const cursor =
      cursorText === undefined ? undefined : decodeCursor(cursorText);
    const access = await sharedFolder(c.env.DB, link, folderId);
    if (
      access === undefined ||
      (cursorText !== undefined && cursor === undefined)
    ) {
      return dead(c);
    }
    const listing = await listFolder(
      c.env.DB,
      folderId,
      cursor,
      options.listingPageSize,
    );
    used(c, link);
    return c.html(
      folderPage({
        linkId: link.id,
        expiresAt: link.expiresAt,
        folder: access.folder,
        breadcrumbs: access.breadcrumbs,
        firstPage: cursor === undefined,
        ...listing,
      }),
    );
  };

  app.get("/assets/:name", (c) => {
    const asset = ASSETS.get(c.req.param("name"));
    return asset === undefined
      ? c.notFound()
      : c.body(asset.body, 200, {
          "Content-Type": asset.type,
          "Cache-Control": "public, max-age=3600",
        });
  });

  // Also what is left of a link that was cut short or got a stray full stop:
  // people should get the page for that, not JSON. `/s/test` stays JSON.
  const linkPaths = ["/:token{[^/]{16,}}", "/:token{[^/]{16,}}/"];
  app.on("GET", linkPaths, async (c) => {
    const token = c.req.param("token") ?? "";
    const link = await openLink(c.env.DB, token);
    if (link === undefined) {
      return dead(c);
    }
    // The page stays at the link's own address, so copying it from the
    // address bar works. The pages and downloads under it use the cookie,
    // which keeps the secret out of their addresses.
    setCookie(c, cookieName(link.id), token, {
      prefix: "host",
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "Lax",
    });
    if (link.target.kind === "folder") {
      return showFolder(c, link, link.target.id);
    }
    const access = await sharedFile(c.env.DB, link, link.target.id);
    if (access === undefined) {
      return dead(c);
    }
    used(c, link);
    return c.html(
      filePage({
        linkId: link.id,
        expiresAt: link.expiresAt,
        file: access.file,
      }),
    );
  });

  app.get("/v/:link/folders/:folder", async (c) => {
    const link = await linkFromCookie(c, c.req.param("link"));
    return link === undefined
      ? dead(c)
      : showFolder(c, link, c.req.param("folder"));
  });

  app.get("/v/:link/files/:file", async (c) => {
    const link = await linkFromCookie(c, c.req.param("link"));
    const access =
      link === undefined
        ? undefined
        : await sharedFile(c.env.DB, link, c.req.param("file"));
    if (link === undefined || access === undefined) {
      return dead(c);
    }
    used(c, link);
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

  app.onError((error, c) => {
    const storage =
      error instanceof S3Error || error instanceof StorageUnavailableError;
    // Never the path: it can hold the secret.
    console.error(
      storage
        ? error.message
        : `shares: unhandled error: ${error.name}: ${error.message}`,
    );
    return c.html(errorPage(), storage ? 503 : 500);
  });

  return app;
}
