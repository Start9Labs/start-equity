-- PDFs issued together, for one kind of security. Files are JSON: name, MD5 in the document store, and the fields each names.
CREATE TABLE document_set (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('stock', 'equity_compensation', 'convertible', 'warrant')),
  name TEXT NOT NULL,
  files TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  updated_by INTEGER REFERENCES user (id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- The set a plan's new drafts start with, bound to the cap table the plan belongs to.
CREATE TABLE plan_document_set (
  lineage INTEGER NOT NULL REFERENCES package_version (seq),
  plan_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('stock', 'equity_compensation')),
  set_id TEXT NOT NULL REFERENCES document_set (id) ON DELETE CASCADE,
  PRIMARY KEY (lineage, plan_id, kind)
);

-- What a security's documents were made from, to tell when its terms no longer match them.
CREATE TABLE generated_documents (
  lineage INTEGER NOT NULL REFERENCES package_version (seq),
  security_id TEXT NOT NULL,
  set_id TEXT REFERENCES document_set (id) ON DELETE SET NULL,
  set_revision INTEGER NOT NULL,
  custom_fields TEXT NOT NULL,
  field_values TEXT NOT NULL,
  document_ids TEXT NOT NULL,
  PRIMARY KEY (lineage, security_id)
);
