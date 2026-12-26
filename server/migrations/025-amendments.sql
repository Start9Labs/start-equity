-- Whether a document amends an agreement already signed, rather than asking the holder to accept.
ALTER TABLE signing_document ADD COLUMN amendment INTEGER NOT NULL DEFAULT 0;
