-- A guest link: a copy of an artifact's folder that whoever has the link's address may open, until it ends or is
-- revoked. The copy itself is a folder beside the database; its files are never in a row.
CREATE TABLE artifact_shares (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL,
  path TEXT NOT NULL,
  title TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  created_by TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  password_hash TEXT,
  password_gen INTEGER NOT NULL DEFAULT 0,
  copy_bytes INTEGER NOT NULL,
  file_count INTEGER NOT NULL,
  revoked_at INTEGER,
  revoked_by TEXT,
  opened INTEGER NOT NULL DEFAULT 0,
  last_opened_at INTEGER
);
-- The live links are the ones read: by their end.
CREATE INDEX artifact_shares_live ON artifact_shares (expires_at);
