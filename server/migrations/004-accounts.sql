CREATE TABLE new_user (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  -- Null until an invited user sets one.
  password_hash TEXT,
  role TEXT NOT NULL CHECK (role IN ('admin', 'viewer', 'holder')),
  stakeholder_id TEXT,
  holder_package_seq INTEGER REFERENCES package_version (seq),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (holder_package_seq, stakeholder_id),
  CHECK ((role = 'holder') = (stakeholder_id IS NOT NULL)),
  CHECK ((role = 'holder') = (holder_package_seq IS NOT NULL))
);

INSERT INTO new_user (id, username, password_hash, role, created_at)
SELECT id, username, password_hash, role, created_at FROM user;

DROP TABLE user;

ALTER TABLE new_user RENAME TO user;

CREATE TABLE invitation (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE REFERENCES user (id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  invited_by INTEGER REFERENCES user (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
