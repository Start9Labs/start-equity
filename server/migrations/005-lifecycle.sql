-- 1 for a version that replaces the cap table (an import), 0 for one that appends to the version before it.
ALTER TABLE package_version ADD COLUMN replaces INTEGER NOT NULL DEFAULT 1 CHECK (replaces IN (0, 1));

CREATE TABLE draft (
  id TEXT PRIMARY KEY,
  fields TEXT NOT NULL,
  -- The replacement version that owns the draft's OCF references.
  lineage INTEGER NOT NULL REFERENCES package_version (seq),
  revision INTEGER NOT NULL DEFAULT 1,
  updated_by INTEGER REFERENCES user (id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
