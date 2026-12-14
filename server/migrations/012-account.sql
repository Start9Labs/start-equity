CREATE TABLE email_change (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE REFERENCES user (id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TRIGGER cancel_email_change_on_credentials_update
AFTER UPDATE OF username, password_hash ON user
WHEN NEW.username IS NOT OLD.username OR NEW.password_hash IS NOT OLD.password_hash
BEGIN
  DELETE FROM email_change WHERE user_id = NEW.id;
END;

-- A missing optional email preference is on.
ALTER TABLE user ADD COLUMN email_preferences TEXT NOT NULL DEFAULT '{}';
