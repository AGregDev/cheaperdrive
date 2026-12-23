-- Foreign keys that deleting for good has to look up (ADR 0023). Without an
-- index SQLite reads the whole child table for every row deleted: 100 files
-- out of 10,000 cost a million rows read, of the 5 million a day that
-- Workers Free allows.
CREATE INDEX files_current_version ON files (current_version_id);
CREATE INDEX upload_sessions_folder ON upload_sessions (folder_id);
CREATE INDEX activity_actor_share_link ON activity_events (actor_share_link_id)
  WHERE actor_share_link_id IS NOT NULL;
