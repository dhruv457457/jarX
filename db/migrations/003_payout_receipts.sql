CREATE TABLE jarx.payout_receipts (
  workspace_id bigint NOT NULL REFERENCES jarx.workspaces,
  kind text NOT NULL CHECK (kind IN ('release','claim')),
  tx_hash text NOT NULL CHECK (tx_hash ~ '^0x[0-9a-f]{64}$'),
  block_number bigint NOT NULL,
  block_hash text NOT NULL CHECK (block_hash ~ '^0x[0-9a-f]{64}$'),
  amount numeric(78,0) NOT NULL CHECK (amount > 0),
  PRIMARY KEY (workspace_id, kind, tx_hash)
);
CREATE INDEX payout_receipts_recent ON jarx.payout_receipts (workspace_id, block_number DESC);
