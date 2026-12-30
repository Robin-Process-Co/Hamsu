-- Changes of the standing undertaking and the notice about it (Decisions D-282 and D-198). Forward-only and additive.
--
-- Whoever publishes a version declares whether it changes the terms materially, and why. Only a material change asks for
-- a new acceptance. A new row without the declaration is refused; an earlier row without it counts as material.

ALTER TABLE undertaking_version
  ADD COLUMN is_material BOOLEAN NULL,
  ADD COLUMN change_reason TEXT NULL,
  ADD CONSTRAINT undertaking_version_declared_check
    CHECK (is_material IS NOT NULL AND change_reason IS NOT NULL AND btrim(change_reason) <> '') NOT VALID;

-- One row for each account that was told once that an acceptance is due.
CREATE TABLE undertaking_due_notice (
  user_account_id UUID NOT NULL REFERENCES user_account (user_account_id),
  -- The oldest version whose acceptance counts now: a later version that changes nothing material tells nobody again.
  undertaking_version_id UUID NOT NULL REFERENCES undertaking_version (undertaking_version_id),
  trading_party_id UUID NOT NULL REFERENCES trading_party (trading_party_id),
  due_since TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (user_account_id, undertaking_version_id)
);
CREATE TRIGGER undertaking_due_notice_permanent BEFORE UPDATE OR DELETE ON undertaking_due_notice
  FOR EACH ROW EXECUTE FUNCTION undertaking_record_is_permanent();
