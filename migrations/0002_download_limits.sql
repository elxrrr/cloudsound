CREATE TABLE IF NOT EXISTS download_grants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mix_id TEXT NOT NULL,
  cookie_hash TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  token_jti TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dl_grants_mix_cookie ON download_grants(mix_id, cookie_hash, expires_at);
CREATE INDEX IF NOT EXISTS idx_dl_grants_mix_ip ON download_grants(mix_id, ip_hash, expires_at);
CREATE INDEX IF NOT EXISTS idx_dl_grants_expires ON download_grants(expires_at);
