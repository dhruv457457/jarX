CREATE TABLE jarx.swap_runs (
  owner text PRIMARY KEY CHECK (owner ~ '^0x[0-9a-f]{40}$'),
  run jsonb NOT NULL
);
