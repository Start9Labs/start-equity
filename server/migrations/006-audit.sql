CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  user_id INTEGER REFERENCES user (id) ON DELETE SET NULL,
  -- Kept after the user is removed.
  username TEXT,
  action TEXT NOT NULL,
  subject TEXT,
  label TEXT,
  reason TEXT CHECK (reason IN ('clerical', 'amendment')),
  note TEXT,
  -- JSON: the fields that changed, each with its label, before and after.
  changes TEXT,
  -- JSON: the whole object before and after, for a modification.
  before TEXT,
  after TEXT,
  package_seq INTEGER REFERENCES package_version (seq)
);

CREATE INDEX audit_log_subject ON audit_log (subject);
