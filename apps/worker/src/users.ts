/**
 * Users and home folders (ADR 0007, 0016, 0019).
 *
 * The first request with a user identity creates the user, their home folder
 * and a `user.join` activity event in one D1 batch (one transaction). The
 * first user ever becomes the owner; the `users_one_owner` index is the
 * backstop. Races are resolved by retrying on the UNIQUE errors D1 reports.
 */
import { UserRole } from "@cheaperdrive/api";
import { z } from "zod";
import { nameKey } from "./names";
import { uuidv7 } from "./uuid";

/** A signed-in user with their home folder. */
export interface CurrentUser {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  homeFolder: { id: string; name: string };
  lastSeenAt: number | null;
  disabledAt: number | null;
}

/** The D1 methods this module uses; `env.DB` satisfies it. */
export type UserDb = Pick<D1Database, "prepare" | "batch">;

/** `last_seen_at` is written at most this often per user. */
export const LAST_SEEN_INTERVAL_MS = 60 * 60 * 1000;
/** Attempts to create a user before giving up with an error (and a 500). */
export const MAX_CREATE_ATTEMPTS = 10;
/** Home folder base names are cut to this many code points (<= 240 UTF-8 bytes). */
const MAX_BASE_NAME_CODE_POINTS = 60;

const UserRow = z.object({
  id: z.string(),
  email: z.string(),
  display_name: z.string().nullable(),
  role: UserRole,
  last_seen_at: z.number().nullable(),
  disabled_at: z.number().nullable(),
  home_id: z.string().nullable(),
  home_name: z.string().nullable(),
});

const NameKeyRow = z.object({ name_key: z.string() });
const ReturnedRole = z.tuple([z.object({ role: UserRole })]);

/** The email's local part, trimmed; the whole email if that is empty. */
export function displayNameFromEmail(email: string): string {
  const at = email.lastIndexOf("@");
  const local = (at === -1 ? email : email.slice(0, at)).trim();
  return local === "" ? email : local;
}

/**
 * The home folder's base name: the display name in NFC, with `/` and control
 * characters replaced by `_`, cut to 60 code points. `Home` when its name key
 * would be empty.
 */
export function homeFolderBaseName(displayName: string): string {
  const cleaned = Array.from(displayName.normalize("NFC"), (char) => {
    const code = char.codePointAt(0) ?? 0;
    return char === "/" || code < 0x20 || code === 0x7f ? "_" : char;
  })
    .slice(0, MAX_BASE_NAME_CODE_POINTS)
    .join("")
    .trim();
  return nameKey(cleaned) === "" ? "Home" : cleaned;
}

/**
 * The first free home folder name: `base`, then `base 2`, `base 3`... whose
 * name key is not in `takenKeys` (the live root folders).
 */
export function pickHomeFolderName(
  base: string,
  takenKeys: ReadonlySet<string>,
): string {
  for (let suffix = 1; ; suffix += 1) {
    const candidate = suffix === 1 ? base : `${base} ${String(suffix)}`;
    if (!takenKeys.has(nameKey(candidate))) {
      return candidate;
    }
  }
}

/** Looks up a user and their home folder by lower-case email. */
export async function findUser(
  db: UserDb,
  email: string,
): Promise<CurrentUser | undefined> {
  const row = await db
    .prepare(
      `SELECT u.id, u.email, u.display_name, u.role, u.last_seen_at, u.disabled_at,
              f.id AS home_id, f.name AS home_name
       FROM users u
       LEFT JOIN folders f ON f.owner_id = u.id AND f.is_home = 1
       WHERE u.email = ?1`,
    )
    .bind(email)
    .first();
  if (row === null) {
    return undefined;
  }
  const user = UserRow.parse(row);
  if (user.home_id === null || user.home_name === null) {
    // Users and home folders are created in one batch, so this is a bug.
    throw new Error("user has no home folder");
  }
  return {
    id: user.id,
    email: user.email,
    displayName: user.display_name ?? displayNameFromEmail(user.email),
    role: user.role,
    homeFolder: { id: user.home_id, name: user.home_name },
    lastSeenAt: user.last_seen_at,
    disabledAt: user.disabled_at,
  };
}

function d1Message(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  const cause = error.cause instanceof Error ? error.cause.message : "";
  return `${error.message} ${cause}`;
}

/** D1 messages for the UNIQUE failures handled below, as workerd reports them. */
const EMAIL_TAKEN = "UNIQUE constraint failed: users.email";
const OWNER_TAKEN = "UNIQUE constraint failed: users.role";
const ROOT_NAME_TAKEN = "UNIQUE constraint failed: index 'folders_live_name'";

async function takenRootKeys(db: UserDb): Promise<Set<string>> {
  const { results } = await db
    .prepare(
      "SELECT name_key FROM folders WHERE parent_id IS NULL AND trashed_at IS NULL",
    )
    .all();
  return new Set(
    z
      .array(NameKeyRow)
      .parse(results)
      .map((row) => row.name_key),
  );
}

/**
 * Creates the user, their home folder and a `user.join` event in one batch.
 * The role is chosen inside the INSERT: only the very first user ever becomes
 * the owner (ADR 0016), so of several first logins exactly one does, and a
 * deployment that has lost its owner never promotes a newcomer. If the same email was created concurrently, the
 * existing user is returned instead.
 */
export async function createUser(
  db: UserDb,
  email: string,
  now: number = Date.now(),
): Promise<CurrentUser> {
  const displayName = displayNameFromEmail(email);
  const baseName = homeFolderBaseName(displayName);
  let forceMember = false;

  for (let attempt = 1; attempt <= MAX_CREATE_ATTEMPTS; attempt += 1) {
    const homeName = pickHomeFolderName(baseName, await takenRootKeys(db));
    const userId = uuidv7(now);
    const homeId = uuidv7(now);
    const role = forceMember
      ? "'member'"
      : "CASE WHEN EXISTS (SELECT 1 FROM users) THEN 'member' ELSE 'owner' END";
    try {
      const [inserted] = await db.batch([
        db
          .prepare(
            `INSERT INTO users (id, email, display_name, role, created_at, last_seen_at)
             VALUES (?1, ?2, ?3, ${role}, ?4, ?4)
             RETURNING role`,
          )
          .bind(userId, email, displayName, now),
        db
          .prepare(
            `INSERT INTO folders (id, owner_id, name, name_key, is_home, created_at, created_by, updated_at)
             VALUES (?1, ?2, ?3, ?4, 1, ?5, ?2, ?5)`,
          )
          .bind(homeId, userId, homeName, nameKey(homeName), now),
        db
          .prepare(
            `INSERT INTO activity_events (id, at, actor_user_id, action, target_kind, target_id, details)
             VALUES (?1, ?2, ?3, 'user.join', 'user', ?3,
               json_object('email', ?4, 'displayName', ?5, 'homeFolderId', ?6,
                 'homeFolderName', ?7, 'role', (SELECT role FROM users WHERE id = ?3)))`,
          )
          .bind(uuidv7(now), now, userId, email, displayName, homeId, homeName),
      ]);
      const [returned] = ReturnedRole.parse(inserted?.results);
      return {
        id: userId,
        email,
        displayName,
        role: returned.role,
        homeFolder: { id: homeId, name: homeName },
        lastSeenAt: now,
        disabledAt: null,
      };
    } catch (error) {
      const message = d1Message(error);
      if (message.includes(EMAIL_TAKEN)) {
        const existing = await findUser(db, email);
        if (existing !== undefined) {
          return existing;
        }
      } else if (message.includes(OWNER_TAKEN)) {
        forceMember = true;
      } else if (!message.includes(ROOT_NAME_TAKEN)) {
        throw error;
      }
      console.warn(
        `users: create attempt ${String(attempt)} lost a race, retrying`,
      );
    }
  }
  throw new Error("users: could not create the user after retries");
}

/**
 * Returns a promise that sets `last_seen_at` to `now` when it is NULL or older
 * than {@link LAST_SEEN_INTERVAL_MS}, or `undefined` when no write is due.
 */
export function touchLastSeen(
  db: UserDb,
  user: CurrentUser,
  now: number = Date.now(),
): Promise<unknown> | undefined {
  const cutoff = now - LAST_SEEN_INTERVAL_MS;
  if (user.lastSeenAt !== null && user.lastSeenAt >= cutoff) {
    return undefined;
  }
  return db
    .prepare(
      `UPDATE users SET last_seen_at = ?1
       WHERE id = ?2 AND (last_seen_at IS NULL OR last_seen_at < ?3)`,
    )
    .bind(now, user.id, cutoff)
    .run();
}
