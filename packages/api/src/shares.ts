/** Share links: the contract of `/api/shares` (ADR 0017, ADR 0022). */
import { z } from "zod";

/** How long a new link can last, in days. `null` in a request means no end date. */
export const SHARE_EXPIRY_DAYS = [7, 30, 90] as const;

/** The expiry offered first (ADR 0017). */
export const DEFAULT_SHARE_EXPIRY_DAYS = 30;

/** Most links in one page of `GET /api/shares`. */
export const SHARES_PAGE_SIZE = 100;

/** What a link opens: one file, or one folder with everything in it. */
export const ShareTargetKind = z.enum(["file", "folder"]);
/** One of {@link ShareTargetKind}'s values. */
export type ShareTargetKind = z.infer<typeof ShareTargetKind>;

/** `POST /api/shares`: make a link to a file or folder. */
export const CreateShareRequest = z.object({
  target: z.object({ kind: ShareTargetKind, id: z.uuid() }),
  /** One of {@link SHARE_EXPIRY_DAYS}, or `null` for a link that never expires. */
  expiresInDays: z.literal(SHARE_EXPIRY_DAYS).nullable(),
});
/** A parsed {@link CreateShareRequest}. */
export type CreateShareRequest = z.infer<typeof CreateShareRequest>;

/** A link that works now. The secret address is never part of it. */
export const ShareLink = z.object({
  id: z.uuid(),
  target: z.object({
    kind: ShareTargetKind,
    id: z.uuid(),
    name: z.string().min(1),
  }),
  createdBy: z.object({ id: z.uuid(), displayName: z.string().min(1) }),
  createdAt: z.int().nonnegative(),
  /** `null` when the link never expires. */
  expiresAt: z.int().nonnegative().nullable(),
  /** When somebody last opened it, to the hour; `null` when nobody has. */
  lastUsedAt: z.int().nonnegative().nullable(),
});
/** A parsed {@link ShareLink}. */
export type ShareLink = z.infer<typeof ShareLink>;

/**
 * `POST /api/shares` response. `path` (`/s/<token>`) holds the secret and is
 * sent this once: the server keeps only a hash of it.
 */
export const CreatedShare = z.object({
  link: ShareLink,
  path: z.string().regex(/^\/s\/[A-Za-z0-9_-]{43}$/u),
});
/** A parsed {@link CreatedShare}. */
export type CreatedShare = z.infer<typeof CreatedShare>;

/** `GET /api/shares`: working links, newest first. `nextCursor` is `null` on the last page. */
export const ShareList = z.object({
  links: z.array(ShareLink),
  nextCursor: z.uuid().nullable(),
});
/** A parsed {@link ShareList}. */
export type ShareList = z.infer<typeof ShareList>;
