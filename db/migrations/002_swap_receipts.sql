CREATE TABLE jarx.swap_receipts (
  workspace_id bigint NOT NULL REFERENCES jarx.workspaces,
  chain_id integer NOT NULL,
  tx_hash text NOT NULL CHECK (tx_hash ~ '^0x[0-9a-f]{64}$'),
  log_index integer NOT NULL CHECK (log_index >= 0),
  block_number bigint NOT NULL,
  block_hash text NOT NULL CHECK (block_hash ~ '^0x[0-9a-f]{64}$'),
  evidence jsonb NOT NULL,
  PRIMARY KEY (workspace_id, chain_id, tx_hash, log_index)
);
CREATE INDEX swap_receipts_recent ON jarx.swap_receipts (workspace_id, block_number DESC, log_index DESC);
