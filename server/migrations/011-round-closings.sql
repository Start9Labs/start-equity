-- The version that recorded a pro forma's closing, and the financing it created.
ALTER TABLE round_model ADD COLUMN closed_seq INTEGER REFERENCES package_version (seq);
ALTER TABLE round_model ADD COLUMN financing_id TEXT;
