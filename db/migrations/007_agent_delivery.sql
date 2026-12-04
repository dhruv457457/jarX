ALTER TABLE jarx.treasury_agent
  ADD COLUMN delivery_recipient text CHECK (
    delivery_recipient ~ '^0x[0-9a-f]{40}$' AND delivery_recipient <> '0x0000000000000000000000000000000000000000'
  );
