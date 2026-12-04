ALTER TABLE jarx.delivery_submissions
  ADD COLUMN rule_revision integer CHECK (rule_revision > 0);
