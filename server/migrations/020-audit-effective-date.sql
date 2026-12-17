-- When a modification took effect: an amendment's effective date, or a clerical correction's issue date.
ALTER TABLE audit_log ADD COLUMN effective_date TEXT;
