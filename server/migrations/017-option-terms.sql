-- A plan's exercise windows and option term, which OCF can't hold, bound to the cap table they
-- were set for.
CREATE TABLE option_terms (
  lineage INTEGER NOT NULL REFERENCES package_version (seq),
  plan_id TEXT NOT NULL,
  terms TEXT NOT NULL,
  updated_by INTEGER REFERENCES user (id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (lineage, plan_id)
);
