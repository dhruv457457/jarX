CREATE TABLE jarx.conversion_receipts (
  workspace_id bigint NOT NULL REFERENCES jarx.workspaces,
  tx_hash text NOT NULL CHECK (tx_hash ~ '^0x[0-9a-f]{64}$'),
  block_number bigint NOT NULL,
  block_hash text NOT NULL CHECK (block_hash ~ '^0x[0-9a-f]{64}$'),
  tx_index integer NOT NULL CHECK (tx_index >= 0),
  amount_in numeric(78,0) NOT NULL CHECK (amount_in > 0),
  received numeric(78,0) NOT NULL CHECK (received > 0),
  PRIMARY KEY (workspace_id, tx_hash)
);
CREATE INDEX conversion_receipts_recent ON jarx.conversion_receipts(workspace_id, block_number DESC, tx_index DESC);

ALTER TABLE jarx.deliveries
  ADD COLUMN conversion_hash text CHECK (conversion_hash IS NULL OR route = 'ethereum-base'),
  ADD FOREIGN KEY (workspace_id, conversion_hash) REFERENCES jarx.conversion_receipts(workspace_id, tx_hash),
  ADD UNIQUE (workspace_id, conversion_hash);
