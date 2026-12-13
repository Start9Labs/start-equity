-- OCF 1.2.0 has no termination event, so the date and type an ISO's treatment depends on live here.
CREATE TABLE termination (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  stakeholder_id TEXT NOT NULL,
  -- The first version of the cap table it was recorded in; a replacement leaves it behind.
  lineage INTEGER NOT NULL REFERENCES package_version (seq),
  date TEXT NOT NULL,
  type TEXT NOT NULL,
  package_seq INTEGER NOT NULL REFERENCES package_version (seq),
  recorded_by INTEGER REFERENCES user (id) ON DELETE SET NULL,
  recorded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX termination_stakeholder ON termination (lineage, stakeholder_id);
