-- Capture history, isolated per anonymous owner.
CREATE TABLE IF NOT EXISTS captures (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  filename TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  data TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS captures_owner_created ON captures (owner_id, created_at DESC);
