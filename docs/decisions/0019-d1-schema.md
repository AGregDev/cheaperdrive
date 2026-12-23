# 0019: D1 schema

- **Status:** Accepted. Trashing a folder no longer marks what is inside it: see ADR [0023](0023-rename-move-and-trash.md).
- **Date:** 2026-12-02
- **Deciders:** owner (signed off on 2026-12-02 with the defaults listed under Open points)
- **Related:** ADR 0003 (Cloudflare Access auth), 0005 (storage backends), 0006 (object keys and manifest), 0007 (family accounts), 0008 (versions and trash), 0009 (encrypted S3 credentials), 0010 (backup CLI), 0016 (owner is first login), 0017 (share links on path). Index: [README.md](README.md). Overview: [../architecture.md](../architecture.md).

## Context

D1 holds all metadata: users, the folder tree, files and versions, upload sessions, share links, settings, devices, backups and activity. File bytes live in the bucket. The bucket plus `manifest.json` can rebuild the tree, but D1 is still the live source for names, permissions and history. A bad schema is expensive to undo: every deploy-button family has its own copy of the database, and migrations only move forward.

Facts about D1 that shape the design (checked 2026-12-02):

- **Size.** 500 MB per database on Workers Free, 10 GB on Paid. 100 bound parameters per query. 100 KB per SQL statement. 2 MB per row or string. 50 queries per Worker invocation on Free, 1,000 on Paid. 30 seconds per query. 50 MB per query result from 2026-11-04. Source: [D1 limits](https://developers.cloudflare.com/d1/platform/limits/).
- **Reads cost.** Free: 5 million rows read and 100,000 rows written per day. Rows read counts rows scanned, not rows returned. Each index adds a written row per write that touches it. Source: [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/).
- **Transactions.** D1 rejects `BEGIN`, `COMMIT` and `ROLLBACK`. `db.batch()` runs its statements in order in one transaction; if one fails, none take effect. A batch counts as one query against the per-invocation limit. Sources: [D1 Database API](https://developers.cloudflare.com/d1/worker-api/d1-database/), [D1 limits](https://developers.cloudflare.com/d1/platform/limits/).
- **Foreign keys** are enforced by default. `PRAGMA defer_foreign_keys = on` defers them until the end of the current transaction, for migrations that rebuild tables. Source: [D1 foreign keys](https://developers.cloudflare.com/d1/sql-api/foreign-keys/).
- **FTS5** is supported, plus the JSON extension and math functions. Source: [D1 SQL statements](https://developers.cloudflare.com/d1/sql-api/sql-statements/).
- **Export.** `wrangler d1 export` does not support virtual tables, "including databases with virtual tables". The documented workaround is to drop the virtual tables, export, and recreate them. A running export blocks other requests. Source: [D1 import and export](https://developers.cloudflare.com/d1/best-practices/import-export-data/).
- **Time Travel** is always on: restore to any minute in the last 7 days (Free) or 30 days (Paid). Source: [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/).
- **Migrations.** `wrangler d1 migrations apply` records applied files in a `d1_migrations` table. A failed migration is rolled back and the previous ones stay applied. Sources: [D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/), [Wrangler D1 commands](https://developers.cloudflare.com/workers/wrangler/commands/d1/). The Deploy button does not run migrations by itself; the repo's `deploy` script must run them ([deploy buttons](https://developers.cloudflare.com/workers/platform/deploy-buttons/)).

## Options considered

### IDs

All public IDs appear in URLs, the API and object keys (`files/<id>`, `versions/<id>/<versionId>`). They must be safe in S3 keys and on every file system, unique across restores, and not reused.

| Option         | Form                                  | For                                                                                                                        | Against                                                                                                    |
| -------------- | ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| UUIDv4         | 36 chars, 122 random bits             | Built in (`crypto.randomUUID()`), no dependency                                                                            | Random order: inserts land all over the primary-key index; no time order for listings or debugging         |
| ULID           | 26 chars, Crockford base32, 80 random | Short, time-sorted                                                                                                         | Not an IETF standard; uppercase by spec; two libraries (TypeScript and Rust) must agree on monotonic rules |
| UUIDv7         | 36 chars, 48-bit ms time + 74 random  | IETF standard ([RFC 9562](https://www.rfc-editor.org/rfc/rfc9562)); time-sorted; `uuid` crates and npm packages support it | 10 chars longer than ULID; reveals the creation time to the millisecond                                    |
| Integer + slug | `INTEGER PRIMARY KEY`                 | Smallest, fastest joins                                                                                                    | Guessable and reused after a restore into a fresh database; would collide in object keys                   |

### Timestamps

`INTEGER` Unix milliseconds (`Date.now()`), against ISO-8601 `TEXT`. Integers are smaller, sort and compare as numbers, and need no parsing. Milliseconds stay far below 2^53, so the export's 52-bit precision note does not affect them. ISO text is easier to read in a raw dump, but the app never needs that.

### Soft delete

A nullable `trashed_at` on folders and files, against moving rows to a separate trash table. A column keeps IDs, versions, share links and activity intact, and restore is one update. The cost: every live query adds `trashed_at IS NULL`, and partial indexes must carry the same condition.

### Folder tree

| Option                         | Move a folder                                               | Breadcrumbs                               | Subtree (trash, restore, permission) | Risk                                                             |
| ------------------------------ | ----------------------------------------------------------- | ----------------------------------------- | ------------------------------------ | ---------------------------------------------------------------- |
| Adjacency list (`parent_id`)   | One row update                                              | Recursive CTE upwards: one read per level | Recursive CTE downwards              | Cycles if a move is not checked                                  |
| Materialized path (`/a/b/c`)   | Rewrite the path of every descendant (many writes)          | Parse one string                          | Indexed prefix range                 | Paths drift if one rewrite is missed; 100,000 writes/day on Free |
| Closure table (ancestor pairs) | Delete and insert ancestor-descendant pairs for the subtree | One indexed query                         | One indexed query                    | Rows grow with depth times size; complex upkeep                  |

Family trees are shallow (under 20 levels) and folders move rarely, but a single move of a big photo folder must not burn the daily write budget. Quota sums do not need the tree at all if `bytes_used` is a counter (see below).

### Files and folders: one table or two

A single `nodes` table would make name uniqueness across files and folders one index, and one FTS table. Two tables keep file-only columns (size, hash, current version) `NOT NULL`, let `versions` reference `files` precisely, and match the product's data model. Cross-table name uniqueness then needs triggers.

### Filename search

FTS5 against `LIKE '%term%'`. `LIKE` with a leading wildcard scans every row: 100,000 files means 100,000 rows read per search, so 50 searches would use 1 million of the 5 million free daily reads. FTS5 reads only matching index pages. Its costs: an extra index to keep in sync, and the export limitation above.

### `bytes_used`

Recompute with `SUM(size)` on every quota check, or keep a counter on `users` updated in the same batch as each change. A sum reads every version row of the user on each upload. A counter costs one write per change and can drift only through a bug, which a periodic recompute catches.

## Decision

### Identifiers and common columns

- **IDs are UUIDv7**, lowercase canonical text (`0193a6f2-...`), generated by the Worker (and by the CLI where it needs one). They are safe in object keys and file names. IDs are not secrets and never grant access; share tokens are separate.
- `files` and `folders` also have an internal `rid INTEGER PRIMARY KEY`. FTS5 needs a stable integer rowid, and SQLite's `VACUUM` may change implicit rowids of tables without an explicit `INTEGER PRIMARY KEY` ([SQLite VACUUM](https://www.sqlite.org/lang_vacuum.html)). `rid` never leaves the database.
- **Timestamps** are `INTEGER` Unix milliseconds, columns named `*_at`.
- **Soft delete** with `trashed_at`, `trashed_by` and `trash_root_id` (the item the user actually trashed). Trashing a folder marks its whole live subtree with the same `trash_root_id`, so restore brings back exactly what was trashed together, and items trashed earlier stay in the trash.
- **Tables are `STRICT`**, so a wrong type fails instead of being stored. D1's `PRAGMA table_list` reports STRICT tables; to verify `CREATE TABLE ... STRICT` on D1 in the schema slice.
- **Booleans** are `INTEGER` with `CHECK (x IN (0, 1))`. Enumerations use `CHECK (x IN (...))` where the set is stable. `activity_events.action` has no `CHECK`: SQLite cannot change a `CHECK` without rebuilding the table, and actions will grow. The Worker validates it with zod.

### Folder tree

**Adjacency list** with `parent_id`, read with recursive CTEs capped at depth 64.

- **Move:** one guarded `UPDATE ... WHERE NOT EXISTS (descendant check)` in a batch; zero changed rows means the move would create a cycle. A trigger cannot do this check, because "the WITH clause cannot be used within a CREATE TRIGGER" ([SQLite WITH clause](https://www.sqlite.org/lang_with.html)).
- **Breadcrumbs and permissions:** walk up from the item. Access is granted if the user owns the root, or a `folder_members` row exists on any ancestor (highest role wins).
- **Roots:** folders with `parent_id IS NULL`. Each user has exactly one home folder (a root). Other roots are top-level shared folders. All roots share one name namespace across the family (`folders_live_name` uses `ifnull(parent_id, '')`), so a home folder takes its member's display name, with a number added when two members share a name.
- **Subtree trash and restore:** `WITH RECURSIVE` over `folders`, then two updates (folders, files) in one batch.

### Names

- **Stored as typed, with a few hard rules.** Name is NFC-normalised. Rejected: empty, `.`, `..`, any `/`, control characters U+0000 to U+001F, U+007F and U+0080 to U+009F, the bidi controls U+061C, U+200E, U+200F, U+202A to U+202E and U+2066 to U+2069 (they can disguise an extension, as in `photo<U+202E>gpj.exe`), unpaired surrogates, names made only of dots and spaces, and more than 255 UTF-8 bytes (which also fits 255 UTF-16 units on Windows and 255 bytes on macOS).
- **Unique per folder, case-insensitive, across files and folders.** The Worker computes `name_key` = NFC, then `toLowerCase()`, then trailing dots and spaces removed (Windows ignores them, so `a.` and `a` would collide there). A partial unique index per table enforces it among live items. Triggers stop a file and a folder with the same key in one folder. SQLite's `NOCASE` folds only ASCII, so it is not used.
- **Windows-invalid names are allowed in storage and mapped on export.** Characters `<>:"\|?*`, trailing dots or spaces, and reserved names such as `CON`, `PRN`, `AUX`, `NUL`, `COM1` to `COM9`, `LPT1` to `LPT9` (also with an extension, like `NUL.txt`) are invalid on Windows ([Microsoft: naming files](https://learn.microsoft.com/en-us/windows/win32/fileio/naming-a-file)). Rejecting them would break folder uploads from phones and Macs, where names like `Why?.jpg` are common. The export command maps them reversibly when the target is Windows and prints every renamed path. The exact mapping is an open point. The web app shows a hint on such names.
- **Restore conflicts:** if a live item already has the name, restore appends ` (restored)` and a number.

### Quotas and `bytes_used`

- `bytes_used` counts every stored version (current and older) of every file the user owns, trashed or not, until purged. That is what the bucket bills.
- A file's `owner_id` is the user who created it. New versions count against that owner, whoever uploads them.
- The counter changes in the same `db.batch()` as the change: `+size` with the version insert at upload completion, `-size` with the version delete at purge or retention. A batch is one transaction, so the counter and the rows never disagree after a commit.
- Upload start checks `bytes_used + reserved + declared <= quota_bytes` inside the `INSERT ... SELECT` that creates the session, where `reserved` is the declared size of the user's other active sessions. Completion checks again with the sum of the stored part sizes.
- A weekly job recomputes `SUM(versions.size)` per owner, fixes any drift, and logs an activity event if it found some. A drift means a bug.
- `CHECK (bytes_used >= 0)` turns a double decrement into a failed batch instead of a silently wrong number.

### Object deletes

Rows and objects cannot be changed atomically together. Writes go bytes first, then D1. Deletes go D1 first: one batch removes the rows, lowers `bytes_used` and queues the keys in `object_deletions`. A job deletes the objects, then the queue rows. The worst case is a retried delete, never a row pointing at a missing object.

### Tables

The first migration, `apps/worker/migrations/0001_initial.sql`, creates the following. Comments explain intent; the migration itself may be split into several files.

```sql
-- Users. One row per Access-allowed email that has signed in.
CREATE TABLE users (
  id            TEXT    PRIMARY KEY,                -- UUIDv7
  email         TEXT    NOT NULL UNIQUE CHECK (email = lower(email)),
  display_name  TEXT,
  role          TEXT    NOT NULL CHECK (role IN ('owner', 'member')),
  quota_bytes   INTEGER CHECK (quota_bytes IS NULL OR quota_bytes >= 0), -- NULL = no quota
  bytes_used    INTEGER NOT NULL DEFAULT 0 CHECK (bytes_used >= 0),
  created_at    INTEGER NOT NULL,
  last_seen_at  INTEGER,
  disabled_at   INTEGER                             -- owner can block a member
) STRICT;
-- Exactly one owner: at most one row may have role 'owner'.
CREATE UNIQUE INDEX users_one_owner ON users (role) WHERE role = 'owner';

-- Folders. Adjacency list; roots have parent_id NULL.
CREATE TABLE folders (
  rid            INTEGER PRIMARY KEY,               -- internal, for FTS5
  id             TEXT    NOT NULL UNIQUE,           -- UUIDv7
  parent_id      TEXT    REFERENCES folders (id),
  owner_id       TEXT    NOT NULL REFERENCES users (id),
  name           TEXT    NOT NULL,
  name_key       TEXT    NOT NULL,
  is_home        INTEGER NOT NULL DEFAULT 0 CHECK (is_home IN (0, 1)),
  created_at     INTEGER NOT NULL,
  created_by     TEXT    NOT NULL REFERENCES users (id),
  updated_at     INTEGER NOT NULL,
  trashed_at     INTEGER,
  trashed_by     TEXT    REFERENCES users (id),
  trash_root_id  TEXT,                              -- folder or file id; no FK
  CHECK (parent_id IS NULL OR parent_id <> id),
  CHECK (is_home = 0 OR parent_id IS NULL),
  CHECK ((trashed_at IS NULL) = (trash_root_id IS NULL))
) STRICT;
CREATE UNIQUE INDEX folders_one_home ON folders (owner_id) WHERE is_home = 1;
-- ifnull() so that root names are unique too (export writes roots side by side).
CREATE UNIQUE INDEX folders_live_name ON folders (ifnull(parent_id, ''), name_key)
  WHERE trashed_at IS NULL;
CREATE INDEX folders_parent ON folders (parent_id);
CREATE INDEX folders_trash_root ON folders (trash_root_id) WHERE trash_root_id IS NOT NULL;

-- Members of shared folders. Access covers the whole subtree.
CREATE TABLE folder_members (
  folder_id  TEXT    NOT NULL REFERENCES folders (id) ON DELETE CASCADE,
  user_id    TEXT    NOT NULL REFERENCES users (id),
  role       TEXT    NOT NULL CHECK (role IN ('viewer', 'editor')),
  added_at   INTEGER NOT NULL,
  added_by   TEXT    NOT NULL REFERENCES users (id),
  PRIMARY KEY (folder_id, user_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX folder_members_user ON folder_members (user_id);

-- Files. size, blake3 and mime_type mirror the current version for fast listings.
CREATE TABLE files (
  rid                 INTEGER PRIMARY KEY,          -- internal, for FTS5
  id                  TEXT    NOT NULL UNIQUE,      -- UUIDv7, used in files/<id>
  folder_id           TEXT    NOT NULL REFERENCES folders (id),
  owner_id            TEXT    NOT NULL REFERENCES users (id), -- quota owner
  name                TEXT    NOT NULL,
  name_key            TEXT    NOT NULL,
  mime_type           TEXT    NOT NULL,
  size                INTEGER NOT NULL CHECK (size >= 0),
  blake3              TEXT    NOT NULL CHECK (length(blake3) = 64), -- hex
  current_version_id  TEXT    NOT NULL
                      REFERENCES versions (id) DEFERRABLE INITIALLY DEFERRED,
  created_at          INTEGER NOT NULL,
  created_by          TEXT    NOT NULL REFERENCES users (id),
  updated_at          INTEGER NOT NULL,
  trashed_at          INTEGER,
  trashed_by          TEXT    REFERENCES users (id),
  trash_root_id       TEXT,
  CHECK ((trashed_at IS NULL) = (trash_root_id IS NULL))
) STRICT;
CREATE UNIQUE INDEX files_live_name ON files (folder_id, name_key) WHERE trashed_at IS NULL;
CREATE INDEX files_folder ON files (folder_id);
CREATE INDEX files_owner ON files (owner_id);
CREATE INDEX files_blake3 ON files (blake3);
CREATE INDEX files_trash_root ON files (trash_root_id) WHERE trash_root_id IS NOT NULL;

-- Versions. Every stored content, including the current one.
CREATE TABLE versions (
  id          TEXT    PRIMARY KEY,                  -- UUIDv7
  file_id     TEXT    NOT NULL REFERENCES files (id) ON DELETE CASCADE,
  object_key  TEXT    NOT NULL UNIQUE,              -- files/<id> or versions/<id>/<versionId>
  size        INTEGER NOT NULL CHECK (size >= 0),
  blake3      TEXT    NOT NULL CHECK (length(blake3) = 64),
  mime_type   TEXT    NOT NULL,
  created_at  INTEGER NOT NULL,
  created_by  TEXT    NOT NULL REFERENCES users (id),
  device_id   TEXT    REFERENCES devices (id)       -- set for CLI uploads
) STRICT;
CREATE INDEX versions_file_created ON versions (file_id, created_at DESC);

-- Upload sessions. One per file upload; rows stay for history until pruned.
CREATE TABLE upload_sessions (
  id                 TEXT    PRIMARY KEY,           -- UUIDv7
  user_id            TEXT    NOT NULL REFERENCES users (id),   -- who uploads
  device_id          TEXT    REFERENCES devices (id),
  quota_user_id      TEXT    NOT NULL REFERENCES users (id),   -- whose quota
  folder_id          TEXT    NOT NULL REFERENCES folders (id) ON DELETE CASCADE,
  file_id            TEXT    NOT NULL,              -- new id, or existing file for a new version
  is_new_file        INTEGER NOT NULL CHECK (is_new_file IN (0, 1)),
  version_id         TEXT    NOT NULL UNIQUE,
  name               TEXT    NOT NULL,
  mime_type          TEXT    NOT NULL,
  declared_size      INTEGER NOT NULL CHECK (declared_size >= 0),
  part_size          INTEGER NOT NULL CHECK (part_size >= 5242880), -- 5 MiB
  part_count         INTEGER NOT NULL CHECK (part_count BETWEEN 0 AND 10000),
  blake3             TEXT    CHECK (blake3 IS NULL OR length(blake3) = 64),
  object_key         TEXT    NOT NULL,
  backend_upload_id  TEXT,                          -- NULL: small file sent with one put
  status             TEXT    NOT NULL
                     CHECK (status IN ('active', 'completed', 'aborted', 'expired')),
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL,
  expires_at         INTEGER NOT NULL,              -- 6 days: before R2's 7-day auto-abort
  completed_at       INTEGER,
  CHECK (status <> 'completed' OR blake3 IS NOT NULL)
) STRICT;
CREATE INDEX upload_sessions_active_quota ON upload_sessions (quota_user_id)
  WHERE status = 'active';
CREATE INDEX upload_sessions_active_expiry ON upload_sessions (expires_at)
  WHERE status = 'active';

-- Parts stored so far. Needed for resume: the R2 binding cannot list parts.
CREATE TABLE upload_parts (
  session_id   TEXT    NOT NULL REFERENCES upload_sessions (id) ON DELETE CASCADE,
  part_number  INTEGER NOT NULL CHECK (part_number BETWEEN 1 AND 10000),
  size         INTEGER NOT NULL CHECK (size > 0),
  etag         TEXT    NOT NULL,
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (session_id, part_number)
) STRICT, WITHOUT ROWID;

-- Share links. Only the SHA-256 of the token is stored.
CREATE TABLE share_links (
  id            TEXT    PRIMARY KEY,                -- UUIDv7
  token_hash    BLOB    NOT NULL UNIQUE CHECK (length(token_hash) = 32),
  file_id       TEXT    REFERENCES files (id) ON DELETE CASCADE,
  folder_id     TEXT    REFERENCES folders (id) ON DELETE CASCADE,
  created_by    TEXT    NOT NULL REFERENCES users (id),
  created_at    INTEGER NOT NULL,
  expires_at    INTEGER,                            -- NULL = never expires (only when chosen)
  revoked_at    INTEGER,
  revoked_by    TEXT    REFERENCES users (id),
  last_used_at  INTEGER,
  CHECK ((file_id IS NULL) <> (folder_id IS NULL))  -- exactly one target
) STRICT;
CREATE INDEX share_links_file ON share_links (file_id) WHERE file_id IS NOT NULL;
CREATE INDEX share_links_folder ON share_links (folder_id) WHERE folder_id IS NOT NULL;
CREATE INDEX share_links_creator ON share_links (created_by);

-- Storage backends. No active row means the R2 binding. Secrets are write-only.
CREATE TABLE storage_settings (
  id               TEXT    PRIMARY KEY,             -- UUIDv7
  backend          TEXT    NOT NULL CHECK (backend IN ('r2', 's3')),
  is_active        INTEGER NOT NULL CHECK (is_active IN (0, 1)),
  preset           TEXT,                            -- e.g. 'b2', 'custom'
  endpoint         TEXT,
  bucket           TEXT,
  region           TEXT,
  ciphertext       BLOB,                            -- AES-GCM of the credentials (ADR 0009)
  iv               BLOB    CHECK (iv IS NULL OR length(iv) = 12),
  key_version      INTEGER,                         -- which master key encrypted it
  access_key_hint  TEXT,                            -- last 4 chars, for the UI only
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  updated_by       TEXT    NOT NULL REFERENCES users (id),
  CHECK (
    (backend = 'r2' AND ciphertext IS NULL AND iv IS NULL AND key_version IS NULL)
    OR (backend = 's3' AND endpoint IS NOT NULL AND bucket IS NOT NULL
        AND region IS NOT NULL AND ciphertext IS NOT NULL AND iv IS NOT NULL
        AND key_version IS NOT NULL)
  )
) STRICT;
CREATE UNIQUE INDEX storage_settings_one_active ON storage_settings (is_active)
  WHERE is_active = 1;

-- Connected PCs. Replaced by migration 0004 (ADR 0024): key_hash instead of
-- access_client_id, and target_folder_id may be NULL.
CREATE TABLE devices (
  id                TEXT    PRIMARY KEY,            -- UUIDv7
  user_id           TEXT    NOT NULL REFERENCES users (id),
  name              TEXT    NOT NULL,
  access_client_id  TEXT    NOT NULL UNIQUE,
  target_folder_id  TEXT    NOT NULL REFERENCES folders (id),
  created_at        INTEGER NOT NULL,
  last_seen_at      INTEGER,
  revoked_at        INTEGER
) STRICT;
CREATE INDEX devices_user ON devices (user_id);

-- Backup runs, one per CLI run (dry runs are not recorded).
CREATE TABLE backup_runs (
  id             TEXT    PRIMARY KEY,               -- UUIDv7
  device_id      TEXT    NOT NULL REFERENCES devices (id),
  started_at     INTEGER NOT NULL,
  finished_at    INTEGER,
  status         TEXT    NOT NULL
                 CHECK (status IN ('running', 'succeeded', 'failed', 'interrupted')),
  files_scanned  INTEGER NOT NULL DEFAULT 0 CHECK (files_scanned >= 0),
  files_sent     INTEGER NOT NULL DEFAULT 0 CHECK (files_sent >= 0),
  files_skipped  INTEGER NOT NULL DEFAULT 0 CHECK (files_skipped >= 0),
  bytes_sent     INTEGER NOT NULL DEFAULT 0 CHECK (bytes_sent >= 0),
  error          TEXT
) STRICT;
CREATE INDEX backup_runs_device_started ON backup_runs (device_id, started_at DESC);

-- Activity feed. Names are copied into details so purged items still read well.
CREATE TABLE activity_events (
  id                   TEXT    PRIMARY KEY,         -- UUIDv7, so id order = time order
  at                   INTEGER NOT NULL,
  actor_user_id        TEXT    REFERENCES users (id),
  actor_device_id      TEXT    REFERENCES devices (id),
  actor_share_link_id  TEXT    REFERENCES share_links (id) ON DELETE SET NULL,
  action               TEXT    NOT NULL,            -- e.g. 'file.upload'; checked by zod
  target_kind          TEXT    CHECK (target_kind IN
                         ('file', 'folder', 'share_link', 'user', 'device', 'settings')),
  target_id            TEXT,                        -- no FK: targets can be purged
  details              TEXT    CHECK (details IS NULL OR json_valid(details))
) STRICT;
CREATE INDEX activity_at ON activity_events (at DESC);
CREATE INDEX activity_actor_user ON activity_events (actor_user_id, at DESC);
CREATE INDEX activity_target ON activity_events (target_id);

-- Retention policy. A single row.
CREATE TABLE retention_settings (
  id             INTEGER PRIMARY KEY CHECK (id = 1),
  keep_versions  INTEGER NOT NULL DEFAULT 10 CHECK (keep_versions >= 1),
  keep_days      INTEGER NOT NULL DEFAULT 30 CHECK (keep_days >= 0),
  trash_days     INTEGER NOT NULL DEFAULT 30 CHECK (trash_days >= 1),
  updated_at     INTEGER NOT NULL,
  updated_by     TEXT    REFERENCES users (id)      -- NULL for the seeded row
) STRICT;
INSERT INTO retention_settings (id, updated_at) VALUES (1, 0);

-- Outbox of object keys to delete from the bucket.
CREATE TABLE object_deletions (
  object_key   TEXT    PRIMARY KEY,
  queued_at    INTEGER NOT NULL,
  attempts     INTEGER NOT NULL DEFAULT 0,
  last_error   TEXT
) STRICT, WITHOUT ROWID;

-- A file and a folder may not share a live name in the same folder.
CREATE TRIGGER files_name_vs_folders_insert BEFORE INSERT ON files
WHEN NEW.trashed_at IS NULL AND EXISTS (
  SELECT 1 FROM folders
  WHERE parent_id = NEW.folder_id AND name_key = NEW.name_key AND trashed_at IS NULL)
BEGIN SELECT RAISE(ABORT, 'name_conflict'); END;

CREATE TRIGGER files_name_vs_folders_update
BEFORE UPDATE OF folder_id, name_key, trashed_at ON files
WHEN NEW.trashed_at IS NULL AND EXISTS (
  SELECT 1 FROM folders
  WHERE parent_id = NEW.folder_id AND name_key = NEW.name_key AND trashed_at IS NULL)
BEGIN SELECT RAISE(ABORT, 'name_conflict'); END;

CREATE TRIGGER folders_name_vs_files_insert BEFORE INSERT ON folders
WHEN NEW.trashed_at IS NULL AND NEW.parent_id IS NOT NULL AND EXISTS (
  SELECT 1 FROM files
  WHERE folder_id = NEW.parent_id AND name_key = NEW.name_key AND trashed_at IS NULL)
BEGIN SELECT RAISE(ABORT, 'name_conflict'); END;

CREATE TRIGGER folders_name_vs_files_update
BEFORE UPDATE OF parent_id, name_key, trashed_at ON folders
WHEN NEW.trashed_at IS NULL AND NEW.parent_id IS NOT NULL AND EXISTS (
  SELECT 1 FROM files
  WHERE folder_id = NEW.parent_id AND name_key = NEW.name_key AND trashed_at IS NULL)
BEGIN SELECT RAISE(ABORT, 'name_conflict'); END;

-- Filename search: two external-content FTS5 tables keyed by rid.
CREATE VIRTUAL TABLE files_fts USING fts5 (
  name, content = 'files', content_rowid = 'rid',
  tokenize = 'unicode61 remove_diacritics 2'
);
CREATE VIRTUAL TABLE folders_fts USING fts5 (
  name, content = 'folders', content_rowid = 'rid',
  tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TRIGGER files_fts_ai AFTER INSERT ON files BEGIN
  INSERT INTO files_fts (rowid, name) VALUES (NEW.rid, NEW.name);
END;
CREATE TRIGGER files_fts_ad AFTER DELETE ON files BEGIN
  INSERT INTO files_fts (files_fts, rowid, name) VALUES ('delete', OLD.rid, OLD.name);
END;
CREATE TRIGGER files_fts_au AFTER UPDATE OF name ON files BEGIN
  INSERT INTO files_fts (files_fts, rowid, name) VALUES ('delete', OLD.rid, OLD.name);
  INSERT INTO files_fts (rowid, name) VALUES (NEW.rid, NEW.name);
END;

CREATE TRIGGER folders_fts_ai AFTER INSERT ON folders BEGIN
  INSERT INTO folders_fts (rowid, name) VALUES (NEW.rid, NEW.name);
END;
CREATE TRIGGER folders_fts_ad AFTER DELETE ON folders BEGIN
  INSERT INTO folders_fts (folders_fts, rowid, name) VALUES ('delete', OLD.rid, OLD.name);
END;
CREATE TRIGGER folders_fts_au AFTER UPDATE OF name ON folders BEGIN
  INSERT INTO folders_fts (folders_fts, rowid, name) VALUES ('delete', OLD.rid, OLD.name);
  INSERT INTO folders_fts (rowid, name) VALUES (NEW.rid, NEW.name);
END;
```

Notes on the SQL:

- **`files.current_version_id`** and **`versions.file_id`** point at each other. The file and its first version are inserted in one batch; the deferred foreign key is checked at commit. `NOT NULL` guarantees every file has content.
- **`name_key` is computed by the Worker,** not by SQL, because SQLite's `lower()` folds only ASCII.
- **Search** uses external-content FTS5 tables, so names are not stored twice. The triggers follow the pattern in the [SQLite FTS5 docs](https://www.sqlite.org/fts5.html) (external content tables). The `unicode61` tokenizer splits `IMG_2034.jpg` into `img`, `2034` and `jpg`, so prefix queries like `img*` work. The Worker turns user input into quoted FTS5 terms with a trailing `*`, so users cannot inject FTS5 operators. Results are joined to `files` or `folders` by `rid`, filtered on `trashed_at IS NULL`, limited to 50, then checked for permission by walking up the tree. Substring search (`trigram` tokenizer) would also match the middle of words; whether D1 ships it is to verify in the search slice.
- **The FTS index can be rebuilt** at any time with `INSERT INTO files_fts (files_fts) VALUES ('rebuild')` (same for `folders_fts`).
- **Purge must never be blocked by a foreign key.** Purging a file cascades to its versions and share links. Activity events keep their row but lose the share-link reference (`ON DELETE SET NULL`), and upload sessions go with their folder (`ON DELETE CASCADE`). A folder that is a device's backup target cannot be trashed: the Worker refuses until the device is moved or revoked.
- **Hash checks for the CLI** pass a JSON array as one parameter and read it with `json_each(?1)`, which avoids the 100-parameter limit.
- **Subtree trash** in one batch (recursive CTE in front of `UPDATE` is allowed outside triggers):

  ```sql
  WITH RECURSIVE sub (id, depth) AS (
    SELECT ?1, 0
    UNION ALL
    SELECT f.id, sub.depth + 1 FROM folders f JOIN sub ON f.parent_id = sub.id
    WHERE sub.depth < 64
  )
  UPDATE folders SET trashed_at = ?2, trashed_by = ?3, trash_root_id = ?1
  WHERE id IN (SELECT id FROM sub) AND trashed_at IS NULL;
  -- second statement in the same batch: the same CTE, then
  -- UPDATE files ... WHERE folder_id IN (SELECT id FROM sub) AND trashed_at IS NULL;
  ```

### Migrations

- Numbered SQL files in `apps/worker/migrations/` (`0001_initial.sql`, `0002_...sql`), applied with `wrangler d1 migrations apply <BINDING> --remote`. The command names the binding, not the database, so it works when a family named its database differently ([deploy buttons](https://developers.cloudflare.com/workers/platform/deploy-buttons/)). `migrations_dir` in the Wrangler file points at this folder if the Wrangler file is not in `apps/worker/`.
- The `deploy` script runs migrations first, then `wrangler deploy`. Deploy-button families get this on every deploy; families who pull upstream get new migration files with the code.
- **Forward-only.** No down migrations. A mistake is fixed with a new migration. An applied file is never edited; CI fails if an existing migration file changes.
- **Expand, then contract.** Migrations run before the new code is live, so the old Worker keeps serving for a moment against the new schema. A migration may only add (tables, nullable columns, indexes). Removing or renaming happens in a later release, once no deployed code uses the old shape.
- **Table rebuilds** (needed to change a `CHECK` or a column type in SQLite) follow the SQLite pattern: create the new table, copy, drop, rename, with `PRAGMA defer_foreign_keys = on`. Triggers and FTS tables on that table are recreated in the same file, then the FTS index is rebuilt.
- **Recovery.** A failed migration is rolled back by Wrangler. For a migration that succeeded but was wrong, D1 Time Travel restores the database to a minute before it (7 days on Free, 30 on Paid).

## Consequences

- **`wrangler d1 export` does not work while the FTS5 tables exist.** A D1 export needs a documented script: drop the FTS triggers and tables, export, recreate them, then `rebuild`. Search fails between the drop and the rebuild, and the export blocks other requests while it runs. The main recovery paths do not use `d1 export`: Time Travel for the database, and the bucket plus `manifest.json` for the files.
- **Database size.** Rough estimate: about 1 KB per file across `files`, one version, indexes and FTS. The 500 MB Free limit then holds roughly 300,000 to 500,000 files with a few versions each. Activity events grow without bound unless pruned. To measure in the schema slice with a load test.
- **Reads stay small** if every list, lookup and permission walk uses an index. Each permission check reads one row per folder level. The weekly `bytes_used` recompute reads every version row once a week.
- **Writes cost more** with more indexes: `files` has 6 secondary indexes plus FTS, so each file insert writes about 8 rows. A whole upload (session, parts, file, version, counter, event) writes roughly 20 to 30 rows, more for many-part files. 100,000 writes a day on Free then allows roughly 3,000 to 5,000 uploads a day. That is enough for normal use, but a first bulk import of a photo library may need to spread over several days or run on Workers Paid.
- **Names may differ from what Windows accepts.** The export command must map them, and the restore drill must include such names.
- **IDs reveal creation time.** Acceptable: object keys and IDs are visible only to people who can already see the file.
- **The client's BLAKE3 hash is trusted, not checked.** The Worker cannot hash content. The export command verifies hashes when it downloads.
- **No backend column on versions.** All objects are assumed to live in the active backend. Switching backends (PRODUCT open question 1) will need a migration that adds one.
- **Strict typing and `CHECK`s** catch bugs early but make some changes need a table rebuild.

## Open points

1. **Windows paths over 260 characters.** The export command needs a rule: the long-path prefix, or a report. To decide in the export slice.
2. **To verify on D1** in the schema slice. The SQL above runs on local SQLite 3.50.4 (tested: the one-owner index, the name-conflict triggers, the FTS triggers and rebuild, the subtree trash, `json_each`). On 2026-12-02 the migration also applied cleanly to local D1 (Wrangler 4.170.0, workerd 1.20261129.1), and all of these worked there: `STRICT` tables (a wrong type is rejected), `DEFERRABLE INITIALLY DEFERRED` foreign keys, recursive CTEs in front of `UPDATE`, `RAISE(ABORT)` in triggers, external-content FTS5 and the `trigram` tokenizer. Still to confirm on remote D1 at the first real deploy. One finding: a deferred foreign-key failure at commit comes back as an opaque `internal error; reference = ...`, not a foreign-key message, so the Worker must check that a version exists before it commits, instead of parsing the error.

Resolved by the owner at sign-off (2026-12-02):

- **Folder roles** are `viewer` and `editor`. Editors add, rename, move, trash and share inside the folder. Only the file's creator or the owner deletes from trash for good.
- **Quota.** The file's creator pays, also in shared folders. Versions and trash count, because they count on the bill. An upload session reserves its declared size at start.
- **Retention.** A version is kept if either rule keeps it (last 10, or younger than 30 days). Purging a file from trash removes all its versions.
- **Share links** expire after 30 days by default. `expires_at IS NULL` (never) is allowed only when the person sharing chooses it. Every link can be revoked.
- **Activity events** older than 365 days are deleted by the daily job.
- **Removing a member** disables the account (`disabled_at`). Their files stay. Users are never hard-deleted in v1.
- **Export to Windows** replaces invalid characters with fullwidth look-alikes (for example `？` for `?`), adds `_` to reserved names and to names with trailing dots or spaces, and prints a rename report.
- **Families never add their own migrations** to `apps/worker/migrations/`, so upstream numbering cannot clash.
- **New versions are not copied** (ADR 0006): the first upload is at `files/<id>`, later versions go straight to `versions/<id>/<versionId>`, and `versions.object_key` says where each one is.
