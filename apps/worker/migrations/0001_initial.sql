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

-- CLI devices. access_client_id is the service-token JWT's common_name claim.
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
