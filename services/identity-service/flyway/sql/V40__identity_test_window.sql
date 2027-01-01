-- The time in which one person's own identity may be checked at the provider on Test/Stage. Forward-only and additive:
-- no window is opened here. A window counts until its end or until it is ended; nothing else of it ever changes and it is
-- never removed. What was asked in it is in provider_call_attempt. No identity data is kept here.
CREATE TABLE identity_test_window (
  identity_test_window_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_account_id UUID NOT NULL REFERENCES user_account (user_account_id),
  reason TEXT NOT NULL CHECK (btrim(reason) <> ''),
  -- Where the price of each question and the limit are approved. Words, never an amount that is counted with.
  cost_approval TEXT NOT NULL CHECK (btrim(cost_approval) <> ''),
  opened_by TEXT NOT NULL,
  opened_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  ends_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ NULL,
  ended_by TEXT NULL,
  end_reason TEXT NULL,
  CHECK (ends_at > opened_at AND ends_at <= opened_at + INTERVAL '24 hours'),
  CHECK (num_nonnulls(ended_at, ended_by, end_reason) IN (0, 3) AND (end_reason IS NULL OR btrim(end_reason) <> ''))
);
CREATE INDEX idx_identity_test_window_user ON identity_test_window (user_account_id, opened_at);

CREATE FUNCTION identity_test_window_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL
    AND (NEW.identity_test_window_id, NEW.user_account_id, NEW.reason, NEW.cost_approval, NEW.opened_by, NEW.opened_at, NEW.ends_at)
      = (OLD.identity_test_window_id, OLD.user_account_id, OLD.reason, OLD.cost_approval, OLD.opened_by, OLD.opened_at, OLD.ends_at)
  THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'a window of an identity test is only ended, and once' USING ERRCODE = 'restrict_violation';
END $$;
CREATE TRIGGER identity_test_window_only_ended BEFORE UPDATE ON identity_test_window
  FOR EACH ROW EXECUTE FUNCTION identity_test_window_guard();
CREATE TRIGGER identity_test_window_not_deleted BEFORE DELETE ON identity_test_window
  FOR EACH ROW EXECUTE FUNCTION undertaking_record_is_permanent();
CREATE TRIGGER identity_test_window_not_emptied BEFORE TRUNCATE ON identity_test_window
  FOR EACH STATEMENT EXECUTE FUNCTION undertaking_record_is_permanent();
