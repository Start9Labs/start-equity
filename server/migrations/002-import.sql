CREATE TABLE import_draft (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  -- An empty draft retains its revision between imports.
  revision INTEGER NOT NULL DEFAULT 0,
  draft TEXT,
  started_by INTEGER REFERENCES user (id) ON DELETE SET NULL,
  started_at TEXT,
  updated_by INTEGER REFERENCES user (id) ON DELETE SET NULL,
  updated_at TEXT
);

INSERT INTO import_draft (id) VALUES (1);
