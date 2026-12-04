CREATE TABLE jarx.deliveries (
  workspace_id bigint NOT NULL REFERENCES jarx.workspaces,
  source_hash text NOT NULL CHECK (source_hash ~ '^0x[0-9a-f]{64}$'),
  destination_hash text CHECK (destination_hash ~ '^0x[0-9a-f]{64}$'),
  recipient text NOT NULL CHECK (recipient ~ '^0x[0-9a-f]{40}$'),
  amount numeric(78,0) NOT NULL CHECK (amount > 0),
  max_fee numeric(78,0) NOT NULL CHECK (max_fee >= 0 AND max_fee < amount),
  received numeric(78,0) CHECK (received > 0 AND received <= amount),
  state text NOT NULL CHECK (state IN ('source_pending','source_failed','waiting_attestation','ready_to_mint','destination_pending','delivered')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id,source_hash)
);
