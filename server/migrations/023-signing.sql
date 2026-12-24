-- The service that collects signatures, if one is connected.
CREATE TABLE signing_service (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  kind TEXT NOT NULL CHECK (kind IN ('documenso', 'docuseal')),
  address TEXT NOT NULL,
  api_key TEXT NOT NULL
);

-- A template in that service and what it is for: which signer is the holder, who else signs, and
-- which of StartEquity's fields each template field shows, as JSON.
CREATE TABLE agreement (
  id TEXT PRIMARY KEY,
  security_kind TEXT NOT NULL CHECK (security_kind IN ('stock', 'equity_compensation', 'convertible', 'warrant')),
  name TEXT NOT NULL,
  template_id TEXT NOT NULL,
  holder_signer TEXT NOT NULL,
  signers TEXT NOT NULL,
  fields TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1
);

-- The agreement a plan's new drafts start with, bound to the cap table the plan belongs to.
CREATE TABLE plan_agreement (
  lineage INTEGER NOT NULL REFERENCES package_version (seq),
  plan_id TEXT NOT NULL,
  security_kind TEXT NOT NULL CHECK (security_kind IN ('stock', 'equity_compensation')),
  agreement_id TEXT NOT NULL REFERENCES agreement (id) ON DELETE CASCADE,
  PRIMARY KEY (lineage, plan_id, security_kind)
);

-- One document sent, or to send, for a security. `sent` keeps the values and signer it was made with.
CREATE TABLE signing_document (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lineage INTEGER NOT NULL REFERENCES package_version (seq),
  security_id TEXT NOT NULL,
  agreement_id TEXT REFERENCES agreement (id) ON DELETE SET NULL,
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
