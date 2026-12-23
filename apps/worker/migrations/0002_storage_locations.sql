-- Where each object lives, so files can move between buckets (ADR 0021).
-- 'r2' is the R2 binding; any other value is a storage_settings.id. There is
-- no foreign key, because the binding has no row there.
ALTER TABLE versions ADD COLUMN storage_id TEXT NOT NULL DEFAULT 'r2';
CREATE INDEX versions_storage ON versions (storage_id, id);
ALTER TABLE upload_sessions ADD COLUMN storage_id TEXT NOT NULL DEFAULT 'r2';

-- One row per S3 bucket: a second row for the same bucket would make the move
-- job copy files onto themselves and then delete them.
CREATE UNIQUE INDEX storage_settings_bucket ON storage_settings (endpoint, bucket)
  WHERE backend = 's3';

-- The deletion outbox, rebuilt because its key now includes the bucket.
-- moved = 1 marks the old copy of a file that moved to another bucket.
CREATE TABLE object_deletions_new (
  storage_id   TEXT    NOT NULL DEFAULT 'r2',
  object_key   TEXT    NOT NULL,
  queued_at    INTEGER NOT NULL,
  attempts     INTEGER NOT NULL DEFAULT 0,
  last_error   TEXT,
  moved        INTEGER NOT NULL DEFAULT 0 CHECK (moved IN (0, 1)),
  PRIMARY KEY (storage_id, object_key)
) STRICT, WITHOUT ROWID;
INSERT INTO object_deletions_new (object_key, queued_at, attempts, last_error)
  SELECT object_key, queued_at, attempts, last_error FROM object_deletions;
DROP TABLE object_deletions;
ALTER TABLE object_deletions_new RENAME TO object_deletions;
CREATE INDEX object_deletions_queue ON object_deletions (attempts, queued_at)
  WHERE moved = 0;
CREATE INDEX object_deletions_moved ON object_deletions (queued_at) WHERE moved = 1;

-- Copies that need more than one run: large files and failed attempts.
CREATE TABLE storage_copies (
  version_id         TEXT    PRIMARY KEY,           -- no FK: cleaned up by the job
  target_id          TEXT    NOT NULL,              -- the bucket copied to
  object_key         TEXT    NOT NULL,
  backend_upload_id  TEXT,                          -- NULL: no multipart upload open
  part_size          INTEGER,
  parts              TEXT    NOT NULL DEFAULT '[]' CHECK (json_valid(parts)),
  attempts           INTEGER NOT NULL DEFAULT 0,
  retry_at           INTEGER NOT NULL DEFAULT 0,
  last_error         TEXT                           -- never names, keys or secrets
) STRICT, WITHOUT ROWID;

-- One holder at a time per job.
CREATE TABLE job_leases (
  name        TEXT    PRIMARY KEY,
  holder      TEXT    NOT NULL,
  expires_at  INTEGER NOT NULL
) STRICT, WITHOUT ROWID;
