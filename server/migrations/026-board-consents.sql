-- One request for the board to approve drafts, or an approval recorded from elsewhere, which has no template.
-- `signers` is who the admin confirmed as the whole board; `links` says where each of them signs,
-- and `notice` how emailing them went.
CREATE TABLE board_consent (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lineage INTEGER NOT NULL REFERENCES package_version (seq),
  state TEXT NOT NULL CHECK (state IN ('sending', 'pending', 'cancelling', 'approved', 'declined', 'cancelled')),
  template TEXT,
  signers TEXT NOT NULL,
  document_id TEXT,
  links TEXT,
  signed INTEGER NOT NULL DEFAULT 0,
  approved_on TEXT,
  problem TEXT,
  notice TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- The consent a draft is in, and the draft's terms as that consent lists them.
ALTER TABLE draft ADD COLUMN consent_id INTEGER REFERENCES board_consent (id);
ALTER TABLE draft ADD COLUMN consent_terms TEXT;
