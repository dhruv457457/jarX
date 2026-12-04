CREATE INDEX swap_receipts_workspace_time
  ON jarx.swap_receipts (workspace_id, ((evidence->>'time')::bigint));

CREATE TABLE jarx.chat_model_usage (
  day date PRIMARY KEY,
  calls integer NOT NULL CHECK (calls > 0)
);
