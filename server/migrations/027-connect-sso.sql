-- The session that is connecting its account to the provider, or null for a sign-in. Ending the session ends the attempt.
ALTER TABLE sso_pending ADD COLUMN session_hash TEXT REFERENCES session (token_hash) ON DELETE CASCADE;
CREATE INDEX sso_pending_session ON sso_pending (session_hash);
