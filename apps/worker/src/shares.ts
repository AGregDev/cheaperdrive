/**
 * Share links for the family (ADR 0017, ADR 0022): make one, list the ones
 * that work, turn one off. Opening a link without an account is visitor.ts.
 *
 * The token is 256 random bits. D1 keeps only its SHA-256, so the address is
 * shown once, in the response that creates it, and never logged.
 */
import {
  CreatedShare,
  SHARES_PAGE_SIZE,
  ShareLink,
  ShareTargetKind,
  type CreateShareRequest,
  type ShareList,
} from "@cheaperdrive/api";
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { z as zod } from "zod";
import { allRows, type Db } from "./db";
import { ApiError } from "./errors";
import { fileAccess } from "./files";
import { toBase64Url } from "./folders";
import {
  commonErrors,
  errorContent,
  userSecurity,
  type AppEnv,
} from "./routing";
import {
  CreatedShareSchema,
  CreateShareRequestSchema,
  IdParamsSchema,
  ShareListSchema,
} from "./schemas";
import { folderAccess } from "./tree";
import type { CurrentUser } from "./users";
import { uuidv7 } from "./uuid";

const DAY_MS = 24 * 60 * 60 * 1000;

/** What a share token looks like: 32 bytes as base64url. */
export const SHARE_TOKEN = /^[A-Za-z0-9_-]{43}$/u;

/** A new random share token. */
export function newShareToken(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

/** The SHA-256 of a token, which is all that D1 stores. */
export function hashShareToken(token: string): Promise<ArrayBuffer> {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
}

const LinkRow = zod.object({
  id: zod.string(),
  kind: ShareTargetKind,
  target_id: zod.string(),
  target_name: zod.string(),
  created_by: zod.string(),
  created_by_name: zod.string(),
  created_at: zod.number(),
  expires_at: zod.number().nullable(),
  last_used_at: zod.number().nullable(),
});

/** Every link with its target and creator; add a `WHERE` on alias `s`. */
const SELECT_LINKS = `
  SELECT s.id, iif(s.file_id IS NULL, 'folder', 'file') AS kind,
    coalesce(s.file_id, s.folder_id) AS target_id,
    coalesce(fi.name, fo.name) AS target_name,
    s.created_by, u.display_name AS created_by_name,
    s.created_at, s.expires_at, s.last_used_at
  FROM share_links s
  JOIN users u ON u.id = s.created_by
  LEFT JOIN files fi ON fi.id = s.file_id
  LEFT JOIN folders fo ON fo.id = s.folder_id`;

function shareLink(row: zod.infer<typeof LinkRow>): ShareLink {
  return ShareLink.parse({
    id: row.id,
    target: { kind: row.kind, id: row.target_id, name: row.target_name },
    createdBy: { id: row.created_by, displayName: row.created_by_name },
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    lastUsedAt: row.last_used_at,
  });
}

/**
 * Makes a link to something `user` may see. Throws {@link ApiError}
 * `not_found` for anything else, and `invalid_request` for a home folder:
 * one link would open every file the person has, now and later.
 */
export async function createShare(
  db: Db,
  user: CurrentUser,
  { target, expiresInDays }: CreateShareRequest,
  now: number = Date.now(),
): Promise<CreatedShare> {
  let name: string;
  if (target.kind === "file") {
    const access = await fileAccess(db, user.id, target.id);
    if (access === undefined) {
      throw new ApiError("not_found");
    }
    name = access.file.name;
  } else {
    const access = await folderAccess(db, user.id, target.id);
    if (access === undefined) {
      throw new ApiError("not_found");
    }
    if (access.folder.parentId === null) {
      throw new ApiError(
        "invalid_request",
        "Your home folder cannot be shared. Share a folder inside it.",
      );
    }
    name = access.folder.name;
  }
  const id = uuidv7(now);
  const token = newShareToken();
  const expiresAt =
    expiresInDays === null ? null : now + expiresInDays * DAY_MS;
  await db.batch([
    db
      .prepare(
        `INSERT INTO share_links (id, token_hash, file_id, folder_id, created_by, created_at, expires_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
      )
      .bind(
        id,
        await hashShareToken(token),
        target.kind === "file" ? target.id : null,
        target.kind === "folder" ? target.id : null,
        user.id,
        now,
        expiresAt,
      ),
    db
      .prepare(
        `INSERT INTO activity_events (id, at, actor_user_id, action, target_kind, target_id, details)
         VALUES (?1, ?2, ?3, 'share.create', 'share_link', ?4,
           json_object('kind', ?5, 'targetId', ?6, 'expiresAt', ?7))`,
      )
      .bind(uuidv7(now), now, user.id, id, target.kind, target.id, expiresAt),
  ]);
  return CreatedShare.parse({
    link: {
      id,
      target: { ...target, name },
      createdBy: { id: user.id, displayName: user.displayName },
      createdAt: now,
      expiresAt,
      lastUsedAt: null,
    },
    path: `/s/${token}`,
  });
}

/**
 * One page of links that are neither turned off nor expired, newest first:
 * a member's own, and everyone's for the family owner. `before` is the last
 * id of the page before.
 */
export async function listShares(
  db: Db,
  user: CurrentUser,
  before: string | undefined,
  pageSize: number = SHARES_PAGE_SIZE,
  now: number = Date.now(),
): Promise<ShareList> {
  const found = await allRows(
    LinkRow,
    db
      .prepare(
        `${SELECT_LINKS}
         WHERE s.revoked_at IS NULL
           AND (s.expires_at IS NULL OR s.expires_at > ?1)
           AND (?2 = 1 OR s.created_by = ?3)
           AND (?4 IS NULL OR s.id < ?4)
         ORDER BY s.id DESC LIMIT ?5`,
      )
      .bind(
        now,
        user.role === "owner" ? 1 : 0,
        user.id,
        before ?? null,
        pageSize + 1,
      ),
  );
  const links = found.slice(0, pageSize).map(shareLink);
  return {
    links,
    nextCursor: found.length > pageSize ? (links.at(-1)?.id ?? null) : null,
  };
}

/**
 * Turns a link off for good. Its creator and the family owner may; for
 * anyone else, and for a link already off, it throws `not_found`.
 */
export async function revokeShare(
  db: Db,
  user: CurrentUser,
  id: string,
  now: number = Date.now(),
): Promise<void> {
  const [revoked] = await db.batch([
    db
      .prepare(
        `UPDATE share_links SET revoked_at = ?2, revoked_by = ?3
         WHERE id = ?1 AND revoked_at IS NULL AND (?4 = 1 OR created_by = ?3)
         RETURNING id`,
      )
      .bind(id, now, user.id, user.role === "owner" ? 1 : 0),
    // changes() is the number of rows the UPDATE just before this changed.
    db
      .prepare(
        `INSERT INTO activity_events (id, at, actor_user_id, action, target_kind, target_id)
         SELECT ?1, ?2, ?3, 'share.revoke', 'share_link', ?4 WHERE changes() = 1`,
      )
      .bind(uuidv7(now), now, user.id, id),
  ]);
  if (revoked?.results.length !== 1) {
    throw new ApiError("not_found");
  }
}

const createShareRoute = createRoute({
  method: "post",
  path: "/api/shares",
  summary: "Share a file or folder with a link",
  description:
    "Anyone with the link can open the target without signing in, until it expires or is turned off. `path` holds the secret and is sent only in this response.",
  security: userSecurity,
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: CreateShareRequestSchema } },
    },
  },
  responses: {
    201: {
      description: "The new link.",
      content: { "application/json": { schema: CreatedShareSchema } },
    },
    400: errorContent(
      "`invalid_request`: the body is not valid, or the target is a home folder.",
    ),
    404: errorContent(
      "`not_found`: no such live file or folder, or one this user may not see.",
    ),
    ...commonErrors(true),
  },
});

const listSharesRoute = createRoute({
  method: "get",
  path: "/api/shares",
  summary: "List the share links that work",
  description:
    "Links that are neither turned off nor expired, newest first: a member's own, and the whole family's for the owner.",
  security: userSecurity,
  request: {
    query: z.object({
      cursor: z
        .uuid()
        .optional()
        .openapi({ description: "`nextCursor` from the previous page." }),
    }),
  },
  responses: {
    200: {
      description: "One page of links.",
      content: { "application/json": { schema: ShareListSchema } },
    },
    400: errorContent("`invalid_request`: a malformed cursor."),
    ...commonErrors(false),
  },
});

const revokeShareRoute = createRoute({
  method: "delete",
  path: "/api/shares/{id}",
  summary: "Turn a share link off",
  description:
    "The link stops working at the next request and cannot be turned on again. Its creator and the owner may do this.",
  security: userSecurity,
  request: { params: IdParamsSchema },
  responses: {
    204: { description: "The link is off." },
    400: errorContent("`invalid_request`: a malformed id."),
    404: errorContent(
      "`not_found`: no such link, one already off, or one this user may not manage.",
    ),
    ...commonErrors(true),
  },
});

/** Adds the share link routes for signed-in users to `app`. */
export function registerShareRoutes(app: OpenAPIHono<AppEnv>): void {
  app.openapi(createShareRoute, async (c) =>
    c.json(
      await createShare(c.env.DB, c.get("user"), c.req.valid("json")),
      201,
    ),
  );
  app.openapi(listSharesRoute, async (c) =>
    c.json(
      await listShares(c.env.DB, c.get("user"), c.req.valid("query").cursor),
      200,
    ),
  );
  app.openapi(revokeShareRoute, async (c) => {
    await revokeShare(c.env.DB, c.get("user"), c.req.valid("param").id);
    return c.body(null, 204);
  });
}
