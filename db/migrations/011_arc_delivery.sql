ALTER TABLE jarx.deliveries ADD COLUMN route text NOT NULL DEFAULT 'base-ethereum'
  CHECK (route IN ('base-ethereum','arc-base'));

ALTER TABLE jarx.deliveries DROP CONSTRAINT deliveries_pkey,
  ADD PRIMARY KEY (workspace_id, route, source_hash);
