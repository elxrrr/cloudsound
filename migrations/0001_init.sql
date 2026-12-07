CREATE TABLE IF NOT EXISTS mixes (
  id TEXT PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  artist TEXT NOT NULL DEFAULT '',
  subtitle TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  tracklist_json TEXT NOT NULL DEFAULT '[]',
  genre TEXT NOT NULL DEFAULT '',
  recorded_at TEXT NOT NULL DEFAULT '',
  duration_seconds REAL NOT NULL DEFAULT 0,
  audio_key TEXT,
  audio_mime TEXT,
  audio_size INTEGER NOT NULL DEFAULT 0,
  audio_bitrate_kbps INTEGER,
  artwork_key TEXT,
  artwork_mime TEXT,
  artwork_size INTEGER NOT NULL DEFAULT 0,
  accent_color TEXT NOT NULL DEFAULT '#2c1518',
  accent_secondary TEXT NOT NULL DEFAULT '#0d0c0e',
  published INTEGER NOT NULL DEFAULT 1,
  play_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mixes_created ON mixes(published, created_at DESC);

CREATE TABLE IF NOT EXISTS usage_daily (
  day TEXT PRIMARY KEY,
  worker_requests INTEGER NOT NULL DEFAULT 0,
  r2_class_a INTEGER NOT NULL DEFAULT 0,
  r2_class_b INTEGER NOT NULL DEFAULT 0,
  bytes_streamed INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS pending_uploads (
  upload_id TEXT PRIMARY KEY,
  mix_id TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  expected_bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
INSERT OR IGNORE INTO settings (key, value) VALUES ('manual_lockout', '0');
INSERT OR IGNORE INTO settings (key, value) VALUES ('lockout_message', '');
