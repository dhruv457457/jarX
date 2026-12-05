ALTER TABLE jarx.delivery_submissions ADD COLUMN chain_id integer NOT NULL DEFAULT 84532
  CHECK (chain_id IN (84532, 11155111));
ALTER TABLE jarx.delivery_submissions DROP CONSTRAINT delivery_submissions_pkey,
  ADD PRIMARY KEY (operator, chain_id);

CREATE TABLE jarx.incoming_delivery_decisions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id bigint NOT NULL REFERENCES jarx.workspaces,
  decision jsonb NOT NULL
);
CREATE INDEX incoming_delivery_decisions_latest ON jarx.incoming_delivery_decisions(workspace_id,id DESC);
