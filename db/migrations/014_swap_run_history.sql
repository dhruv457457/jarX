CREATE TABLE jarx.swap_run_history (
  owner text NOT NULL REFERENCES jarx.swap_runs(owner),
  run_id uuid NOT NULL,
  archived_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  run jsonb NOT NULL,
  PRIMARY KEY (owner, run_id)
);
CREATE INDEX swap_run_history_recent ON jarx.swap_run_history(owner, archived_at DESC, run_id DESC);
