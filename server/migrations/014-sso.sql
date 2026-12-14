CREATE TABLE sso_client (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  issuer TEXT NOT NULL,
  client_id TEXT NOT NULL,
  scim_enabled INTEGER NOT NULL,
  scim_token_hash TEXT
);

CREATE TABLE directory_user (
  id TEXT PRIMARY KEY,
  email TEXT,
  active INTEGER NOT NULL,
  deleted_at TEXT,
  -- The SCIM resource minus server-owned fields.
  resource TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE directory_group (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- A group may arrive before its users.
CREATE TABLE directory_member (
  group_id TEXT NOT NULL REFERENCES directory_group (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX directory_member_user ON directory_member (user_id);

CREATE TABLE sso_logout (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  jti TEXT NOT NULL UNIQUE,
  sub TEXT,
  sid TEXT,
  expires_at TEXT NOT NULL,
  CHECK (sub IS NOT NULL OR sid IS NOT NULL)
);

CREATE TABLE sso_pending (
  state TEXT PRIMARY KEY,
  verifier TEXT NOT NULL,
  nonce TEXT NOT NULL,
  browser_hash TEXT NOT NULL,
  next TEXT NOT NULL,
  logout_cursor INTEGER NOT NULL,
  expires_at TEXT NOT NULL
);

ALTER TABLE user ADD COLUMN sso_issuer TEXT;
ALTER TABLE user ADD COLUMN sso_sub TEXT CHECK (
  (sso_issuer IS NULL) = (sso_sub IS NULL)
  AND (sso_sub IS NULL OR password_hash IS NULL)
);
CREATE UNIQUE INDEX user_sso_subject ON user (sso_issuer, sso_sub);
ALTER TABLE user ADD COLUMN sso_claim_role TEXT CHECK (sso_claim_role IN ('admin', 'viewer'));

ALTER TABLE session ADD COLUMN sso_sid TEXT;
CREATE INDEX session_user ON session (user_id);
