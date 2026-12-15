-- The company's repurchase rights over a plan's stock or one certificate, which OCF can't hold,
-- bound to the cap table they were set for.
CREATE TABLE repurchase_terms (
  lineage INTEGER NOT NULL REFERENCES package_version (seq),
  subject TEXT NOT NULL CHECK (subject IN ('plan', 'security')),
  subject_id TEXT NOT NULL,
  terms TEXT NOT NULL,
  updated_by INTEGER REFERENCES user (id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (lineage, subject, subject_id)
);
