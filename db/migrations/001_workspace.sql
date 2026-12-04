CREATE TABLE jarx.workspaces (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner text NOT NULL UNIQUE CHECK (owner ~ '^0x[0-9a-f]{40}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE jarx.sources (
  workspace_id bigint NOT NULL REFERENCES jarx.workspaces,
  chain_id integer NOT NULL,
  address text NOT NULL CHECK (address ~ '^0x[0-9a-f]{40}$'),
  kind text NOT NULL CHECK (kind IN ('treasury','jar')),
  PRIMARY KEY (workspace_id, chain_id, address, kind)
);

-- A collector owns one private workspace. Owner membership is enforced by each query.
-- Each job is the single atomic setup step on this chain.
CREATE TABLE jarx.setup_jobs (
  workspace_id bigint NOT NULL REFERENCES jarx.workspaces,
  chain_id integer NOT NULL CHECK (chain_id = 84532),
  config_version integer NOT NULL CHECK (config_version = 1),
  lease_id uuid,
  lease_until timestamptz,
  tx_hash text CHECK (tx_hash ~ '^0x[0-9a-f]{64}$'),
  tx_nonce bigint,
  proof jsonb,
  PRIMARY KEY (workspace_id, chain_id, config_version)
);
