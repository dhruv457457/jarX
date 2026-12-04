CREATE TABLE jarx.delivery_submissions (
  operator text PRIMARY KEY CHECK (operator ~ '^0x[0-9a-f]{40}$'),
  owner text NOT NULL REFERENCES jarx.workspaces(owner),
  source_hash text NOT NULL UNIQUE CHECK (source_hash ~ '^0x[0-9a-f]{64}$'),
  signed_transaction text NOT NULL CHECK (signed_transaction ~ '^0x[0-9a-f]+$'),
  deadline bigint NOT NULL CHECK (deadline > 0)
);
