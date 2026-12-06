CREATE TABLE jarx.managed_jar_reports (
  workspace_id bigint NOT NULL REFERENCES jarx.workspaces,
  factory text NOT NULL CHECK (factory ~ '^0x[0-9a-f]{40}$'),
  jar text NOT NULL CHECK (jar ~ '^0x[0-9a-f]{40}$'),
  report jsonb NOT NULL,
  checked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id,factory,jar)
);
CREATE TABLE jarx.managed_jar_submissions (
  operator text PRIMARY KEY CHECK (operator ~ '^0x[0-9a-f]{40}$'),
  owner text NOT NULL REFERENCES jarx.workspaces(owner),
  factory text NOT NULL CHECK (factory ~ '^0x[0-9a-f]{40}$'),
  hash text NOT NULL UNIQUE CHECK (hash ~ '^0x[0-9a-f]{64}$'),
  intent jsonb NOT NULL
);
CREATE TABLE jarx.managed_jar_receipts (
  workspace_id bigint NOT NULL REFERENCES jarx.workspaces,
  factory text NOT NULL CHECK (factory ~ '^0x[0-9a-f]{40}$'),
  hash text NOT NULL CHECK (hash ~ '^0x[0-9a-f]{64}$'),
  receipt jsonb NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id,factory,hash)
);
