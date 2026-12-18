DROP TABLE sso_pending;
DROP TABLE sso_logout;
DROP TABLE sso_client;

DROP INDEX user_sso_subject;
ALTER TABLE user DROP COLUMN sso_sub;
ALTER TABLE user DROP COLUMN sso_issuer;

ALTER TABLE session DROP COLUMN sso_sid;
