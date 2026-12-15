CREATE TABLE new_user (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  -- Null until an invited user sets one.
  password_hash TEXT,
  role TEXT NOT NULL CHECK (role IN ('admin', 'viewer', 'holder')),
  stakeholder_id TEXT,
  -- The replacement version that owns the stakeholder ID.
  stakeholder_lineage INTEGER REFERENCES package_version (seq),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  email_preferences TEXT NOT NULL DEFAULT '{}',
  UNIQUE (stakeholder_lineage, stakeholder_id),
  CHECK (role <> 'holder' OR stakeholder_id IS NOT NULL),
  CHECK ((stakeholder_id IS NULL) = (stakeholder_lineage IS NULL))
);

INSERT INTO new_user (id, username, password_hash, role, stakeholder_id, stakeholder_lineage,
  created_at, email_preferences)
SELECT id, username, password_hash, role, stakeholder_id,
  (SELECT MAX(seq) FROM package_version WHERE replaces = 1 AND seq <= user.holder_package_seq),
  created_at, email_preferences
FROM user;

-- Retired account IDs remain in audit subjects.
DELETE FROM sqlite_sequence WHERE name = 'new_user';
INSERT INTO sqlite_sequence (name, seq)
SELECT 'new_user', seq FROM sqlite_sequence WHERE name = 'user';

DROP TABLE user;

ALTER TABLE new_user RENAME TO user;

CREATE TRIGGER cancel_email_change_on_credentials_update
AFTER UPDATE OF username, password_hash ON user
WHEN NEW.username IS NOT OLD.username OR NEW.password_hash IS NOT OLD.password_hash
BEGIN
  DELETE FROM email_change WHERE user_id = NEW.id;
END;

CREATE TRIGGER cancel_reset_on_credentials_update
AFTER UPDATE OF username, password_hash ON user
WHEN OLD.password_hash IS NOT NULL
  AND (NEW.username IS NOT OLD.username OR NEW.password_hash IS NOT OLD.password_hash)
BEGIN
  DELETE FROM invitation WHERE user_id = NEW.id;
END;
