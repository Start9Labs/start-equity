-- The service that collects signatures, if one is connected. Its ID is new with every connection.
-- No address means the service StartEquity is configured with, wherever that is now.
CREATE TABLE signing_service (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('documenso', 'docuseal')),
  address TEXT,
  api_key TEXT NOT NULL
);

-- The template a plan's new drafts start with. A template is `<signing_service.id>:<its own ID>`.
CREATE TABLE plan_agreement (
  lineage INTEGER NOT NULL REFERENCES package_version (seq),
  plan_id TEXT NOT NULL,
  security_kind TEXT NOT NULL CHECK (security_kind IN ('stock', 'equity_compensation')),
  template TEXT NOT NULL,
  PRIMARY KEY (lineage, plan_id, security_kind)
);

-- One document sent, or to send, for a security. `sent` keeps the holder and values it shows.
CREATE TABLE signing_document (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lineage INTEGER NOT NULL REFERENCES package_version (seq),
  security_id TEXT NOT NULL,
  template TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('sending', 'pending', 'cancelling', 'signed', 'declined', 'cancelled')),
  document_id TEXT,
  sent TEXT,
  links TEXT,
  problem TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
-- A security has one document its holder is to sign.
CREATE UNIQUE INDEX signing_document_current ON signing_document (lineage, security_id)
WHERE state IN ('sending', 'pending', 'declined');
