-- The provider sessions and pending sign-ins belong to; a different one retires them at startup.
CREATE TABLE sso_client (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  issuer TEXT NOT NULL,
  client_id TEXT NOT NULL
);

-- A verified back-channel logout, kept for as long as a sign-in it names could still complete.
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
  -- The newest logout when the sign-in started; later ones can still refuse it.
  logout_cursor INTEGER NOT NULL,
  expires_at TEXT NOT NULL
);

ALTER TABLE user ADD COLUMN sso_issuer TEXT;
ALTER TABLE user ADD COLUMN sso_sub TEXT CHECK (
  (sso_issuer IS NULL) = (sso_sub IS NULL)
  AND (sso_sub IS NULL OR password_hash IS NULL)
);
CREATE UNIQUE INDEX user_sso_subject ON user (sso_issuer, sso_sub);

ALTER TABLE session ADD COLUMN sso_sid TEXT;
CREATE INDEX session_user ON session (user_id);
