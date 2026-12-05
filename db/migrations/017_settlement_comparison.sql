CREATE TABLE jarx.settlement_comparisons (
  workspace_id bigint NOT NULL REFERENCES jarx.workspaces,
  vault text NOT NULL,
  decision jsonb NOT NULL,
  PRIMARY KEY (workspace_id, vault)
);

CREATE TABLE jarx.workspace_chat_usage (
  workspace_id bigint NOT NULL REFERENCES jarx.workspaces,
  day date NOT NULL,
  calls integer NOT NULL CHECK (calls > 0),
  PRIMARY KEY (workspace_id, day)
);
