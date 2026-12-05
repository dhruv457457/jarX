CREATE TABLE jarx.buyer_resales (
  buyer text NOT NULL,
  owner text NOT NULL,
  release_hash text NOT NULL,
  lot jsonb NOT NULL,
  state text NOT NULL CHECK (state IN ('open', 'sold', 'retained_usdc')),
  acquired_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (buyer, release_hash)
);
CREATE INDEX buyer_resales_open ON jarx.buyer_resales(buyer, owner, acquired_at)
  WHERE state = 'open';
