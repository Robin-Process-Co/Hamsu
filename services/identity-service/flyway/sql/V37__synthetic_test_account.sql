-- Accounts of invented people for acceptance sessions on Test/Stage (Decisions D-299 and D-362). Forward-only and additive: no
-- account is listed here. An entry counts until its end date or until it is ended; it is never changed otherwise and
-- never removed, so an account that was listed once stays known as a test account.
--
-- The test verification of the Super Admin is part of the entry. It is no verification case and no provider result,
-- and it ends with the entry.
CREATE TABLE synthetic_test_account (
  synthetic_test_account_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_account_id UUID NOT NULL REFERENCES user_account (user_account_id),
  reason TEXT NOT NULL CHECK (btrim(reason) <> ''),
  added_by TEXT NOT NULL,
  added_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  ends_at TIMESTAMPTZ NOT NULL,
  test_verified_at TIMESTAMPTZ NULL,
  test_verified_by TEXT NULL,
  test_verify_reason TEXT NULL,
  ended_at TIMESTAMPTZ NULL,
  ended_by TEXT NULL,
  end_reason TEXT NULL,
  CHECK (ends_at > added_at AND ends_at <= added_at + INTERVAL '30 days'),
  CHECK (num_nonnulls(test_verified_at, test_verified_by, test_verify_reason) IN (0, 3)
    AND (test_verify_reason IS NULL OR btrim(test_verify_reason) <> '')),
  CHECK (num_nonnulls(ended_at, ended_by, end_reason) IN (0, 3) AND (end_reason IS NULL OR btrim(end_reason) <> ''))
);
CREATE INDEX idx_synthetic_test_account_user ON synthetic_test_account (user_account_id, added_at);

CREATE FUNCTION synthetic_test_account_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.ended_at IS NULL
    AND (NEW.ended_at IS NOT NULL OR (OLD.test_verified_at IS NULL AND NEW.test_verified_at IS NOT NULL))
    AND (OLD.test_verified_at IS NULL OR (NEW.test_verified_at, NEW.test_verified_by, NEW.test_verify_reason)
      = (OLD.test_verified_at, OLD.test_verified_by, OLD.test_verify_reason))
    AND (NEW.synthetic_test_account_id, NEW.user_account_id, NEW.reason, NEW.added_by, NEW.added_at, NEW.ends_at)
      = (OLD.synthetic_test_account_id, OLD.user_account_id, OLD.reason, OLD.added_by, OLD.added_at, OLD.ends_at)
  THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'an entry of a test account is only verified as a test and ended, each once' USING ERRCODE = 'restrict_violation';
END $$;
CREATE TRIGGER synthetic_test_account_only_ended BEFORE UPDATE ON synthetic_test_account
  FOR EACH ROW EXECUTE FUNCTION synthetic_test_account_guard();
CREATE TRIGGER synthetic_test_account_not_deleted BEFORE DELETE ON synthetic_test_account
  FOR EACH ROW EXECUTE FUNCTION undertaking_record_is_permanent();
CREATE TRIGGER synthetic_test_account_not_emptied BEFORE TRUNCATE ON synthetic_test_account
  FOR EACH STATEMENT EXECUTE FUNCTION undertaking_record_is_permanent();
