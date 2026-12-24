CREATE TABLE users (
  id TEXT PRIMARY KEY,
  google_sub TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  -- The R2 folder. Set from the email at first sign-in and never changed.
  folder TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE sessions (
  -- SHA-256 of the cookie value. The cookie itself is never stored.
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
) WITHOUT ROWID;

CREATE INDEX sessions_by_expiry ON sessions (expires_at);

CREATE TABLE files (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  r2_key TEXT NOT NULL,
  original_name TEXT NOT NULL,
  size INTEGER NOT NULL,
  content_type TEXT NOT NULL,
  -- SHA-256 of the size and the first and last 64 KiB, worked out in the browser.
  fingerprint TEXT NOT NULL,
  last_modified INTEGER,
  -- Read from the photo in the browser and shown to the sender. The stored file is the source of truth.
  taken_at TEXT,
  latitude REAL,
  longitude REAL,
  camera TEXT,
  -- Whole seconds. Set together with the still picture of a video.
  duration INTEGER,
  -- Set while a large file is being sent in parts.
  upload_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'complete')),
  created_at INTEGER NOT NULL,
  completed_at INTEGER
) WITHOUT ROWID;

CREATE INDEX files_by_user ON files (user_id, status, completed_at, id);
CREATE INDEX files_by_fingerprint ON files (user_id, fingerprint);

CREATE TABLE upload_parts (
  file_id TEXT NOT NULL REFERENCES files (id) ON DELETE CASCADE,
  part_number INTEGER NOT NULL,
  etag TEXT NOT NULL,
  PRIMARY KEY (file_id, part_number)
) WITHOUT ROWID;
