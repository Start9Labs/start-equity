-- Whether a document amends an agreement already signed, rather than asking the holder to accept.
ALTER TABLE signing_document ADD COLUMN amendment INTEGER NOT NULL DEFAULT 0;

CREATE INDEX signing_document_last_signed ON signing_document (lineage, security_id, id)
WHERE state = 'signed' AND sent IS NOT NULL;
