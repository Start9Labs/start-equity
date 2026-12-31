ALTER TABLE termination ADD COLUMN event_id TEXT;
CREATE UNIQUE INDEX termination_event ON termination (lineage, event_id);
