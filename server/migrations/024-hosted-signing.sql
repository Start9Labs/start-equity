-- Whether the host configures the connection. It then keeps the address and key last configured,
-- so open agreements can still finish after the host names another service.
ALTER TABLE signing_service ADD COLUMN hosted INTEGER NOT NULL DEFAULT 0;
UPDATE signing_service SET hosted = 1 WHERE address IS NULL;
