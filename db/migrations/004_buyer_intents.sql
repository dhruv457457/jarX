CREATE TABLE jarx.buyer_intents (
  buyer text PRIMARY KEY CHECK (buyer ~ '^0x[0-9a-f]{40}$'),
  owner text NOT NULL CHECK (owner ~ '^0x[0-9a-f]{40}$'),
  intent jsonb NOT NULL
);

CREATE TABLE jarx.buyer_reviews (
  workspace_id bigint PRIMARY KEY REFERENCES jarx.workspaces,
  checked_at bigint NOT NULL,
  review jsonb NOT NULL
);
