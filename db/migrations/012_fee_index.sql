ALTER TABLE jarx.deliveries DROP CONSTRAINT deliveries_route_check,
  ADD CONSTRAINT deliveries_route_check CHECK (route IN ('base-ethereum','arc-base','ethereum-base'));

CREATE TABLE jarx.fee_checkpoints (
  workspace_id bigint NOT NULL REFERENCES jarx.workspaces,
  chain_id integer NOT NULL,
  destination text NOT NULL,
  next_block bigint NOT NULL CHECK (next_block >= 0),
  PRIMARY KEY (workspace_id, chain_id, destination)
);

CREATE TABLE jarx.jar_credits (
  workspace_id bigint NOT NULL REFERENCES jarx.workspaces,
  chain_id integer NOT NULL,
  destination text NOT NULL,
  tx_hash text NOT NULL,
  log_index integer NOT NULL,
  block_number bigint NOT NULL,
  block_hash text NOT NULL,
  token text NOT NULL,
  amount numeric(78,0) NOT NULL CHECK (amount > 0),
  PRIMARY KEY (workspace_id,chain_id,destination,tx_hash,log_index)
);
CREATE INDEX jar_credits_latest ON jarx.jar_credits (workspace_id,chain_id,destination,block_number DESC);
