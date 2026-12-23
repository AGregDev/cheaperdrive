-- PCs sign in as the person who uses them, not with an Access service token
-- (ADR 0024). A PC also has a key of its own, so it can be disconnected.
-- Nothing has written to this table before, so it is replaced, not converted.
PRAGMA defer_foreign_keys = on;
DROP TABLE devices;
CREATE TABLE devices (
  id                TEXT    PRIMARY KEY,            -- UUIDv7
  user_id           TEXT    NOT NULL REFERENCES users (id),
  name              TEXT    NOT NULL,
  key_hash          BLOB    NOT NULL UNIQUE CHECK (length(key_hash) = 32), -- SHA-256
  target_folder_id  TEXT    REFERENCES folders (id), -- where backups go; NULL: no backup
  created_at        INTEGER NOT NULL,
  last_seen_at      INTEGER NOT NULL,
  revoked_at        INTEGER                         -- disconnected
) STRICT;
CREATE INDEX devices_user ON devices (user_id) WHERE revoked_at IS NULL;
CREATE INDEX devices_target_folder ON devices (target_folder_id)
  WHERE target_folder_id IS NOT NULL;
