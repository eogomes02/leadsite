ALTER TABLE site_versions ADD COLUMN parent_version_id TEXT;
CREATE TABLE site_messages (
  id TEXT PRIMARY KEY NOT NULL,
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL UNIQUE,
  prompt TEXT NOT NULL,
  reply TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'working',
  version_id TEXT,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  stages_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);
CREATE TABLE site_assets (
  id TEXT PRIMARY KEY NOT NULL,
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  metadata_json TEXT NOT NULL,
  file_path TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

