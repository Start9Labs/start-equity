CREATE TABLE exercise_request (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  security_id TEXT NOT NULL,
  stakeholder_id TEXT NOT NULL,
  -- The first version of the cap table it was made against; a replacement leaves it behind.
  lineage INTEGER NOT NULL REFERENCES package_version (seq),
  quantity TEXT NOT NULL,
  terms TEXT NOT NULL,
  -- How the holder says they will pay.
  payment TEXT NOT NULL,
  requested_by INTEGER REFERENCES user (id) ON DELETE SET NULL,
  requested_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by INTEGER REFERENCES user (id) ON DELETE SET NULL,
  decided_at TEXT,
  -- Why it was rejected.
  reason TEXT,
  -- The version the approval recorded the exercise in.
  package_seq INTEGER REFERENCES package_version (seq)
);

-- Replaced cap tables do not reserve security IDs in their successors.
CREATE UNIQUE INDEX exercise_request_pending ON exercise_request (lineage, security_id)
  WHERE status = 'pending';
