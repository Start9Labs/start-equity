-- An active account that signs in by emailed link alone; without it, an account with no password or provider awaits its invitation.
ALTER TABLE user ADD COLUMN passwordless INTEGER NOT NULL DEFAULT 0 CHECK (
  passwordless = 0
  OR (passwordless = 1 AND password_hash IS NULL AND sso_sub IS NULL)
);

CREATE TABLE sign_in_link (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES user (id) ON DELETE CASCADE,
  -- The path on this origin to open after signing in.
  next TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX sign_in_link_user ON sign_in_link (user_id);

CREATE TRIGGER cancel_sign_in_links_on_credentials_update
AFTER UPDATE OF username, password_hash, sso_sub, passwordless ON user
WHEN NEW.username IS NOT OLD.username
  OR NEW.password_hash IS NOT OLD.password_hash
  OR NEW.sso_sub IS NOT OLD.sso_sub
  OR NEW.passwordless IS NOT OLD.passwordless
BEGIN
  DELETE FROM sign_in_link WHERE user_id = NEW.id;
END;

DROP TRIGGER cancel_reset_on_credentials_update;
CREATE TRIGGER cancel_reset_on_credentials_update
AFTER UPDATE OF username, password_hash ON user
WHEN (OLD.password_hash IS NOT NULL OR OLD.passwordless = 1)
  AND (NEW.username IS NOT OLD.username OR NEW.password_hash IS NOT OLD.password_hash)
BEGIN
  DELETE FROM invitation WHERE user_id = NEW.id;
END;
