CREATE TABLE jarx.treasury_agent (
  workspace_id bigint PRIMARY KEY REFERENCES jarx.workspaces,
  revision integer NOT NULL CHECK (revision > 0),
  enabled boolean NOT NULL,
  minimum numeric(16,0) NOT NULL CHECK (minimum > 0),
  maximum numeric(16,0) NOT NULL CHECK (maximum >= minimum),
  max_cost_bps integer NOT NULL CHECK (max_cost_bps BETWEEN 1 AND 10000),
  decision jsonb
);
