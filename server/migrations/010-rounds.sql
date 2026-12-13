-- Pro forma models of a priced round, kept off the ledger.
CREATE TABLE round_model (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  model TEXT NOT NULL,
  -- The replacement version that owns the model's OCF references.
  lineage INTEGER NOT NULL REFERENCES package_version (seq),
  revision INTEGER NOT NULL DEFAULT 1,
  updated_by INTEGER REFERENCES user (id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
