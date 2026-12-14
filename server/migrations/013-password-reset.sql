-- A reset link stops working once the password or sign-in email it was sent for changes.
CREATE TRIGGER cancel_reset_on_credentials_update
AFTER UPDATE OF username, password_hash ON user
WHEN OLD.password_hash IS NOT NULL
  AND (NEW.username IS NOT OLD.username OR NEW.password_hash IS NOT OLD.password_hash)
BEGIN
  DELETE FROM invitation WHERE user_id = NEW.id;
END;
