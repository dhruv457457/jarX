CREATE TABLE jarx.managed_jar_actions (
  workspace_id bigint NOT NULL REFERENCES jarx.workspaces,
  factory text NOT NULL CHECK (factory ~ '^0x[0-9a-f]{40}$'),
  hash text NOT NULL CHECK (hash ~ '^0x[0-9a-f]{64}$'),
  action text NOT NULL CHECK (action IN ('create','authorize','revoke')),
  record jsonb NOT NULL,
  expected jsonb NOT NULL DEFAULT '{}'::jsonb,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  checked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id,factory,hash)
);
CREATE INDEX managed_jar_actions_checked ON jarx.managed_jar_actions(workspace_id,checked_at DESC);
