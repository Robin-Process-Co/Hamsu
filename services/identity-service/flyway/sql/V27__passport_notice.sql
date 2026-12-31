-- The holder of a passport is told 30, 7 and 1 days before its last day, and once afterwards (Decision D-329, owner texts OD-123).
-- Forward-only and additive. One row for each notice that was recorded, with its event in the same transaction. The last day
-- is part of the key: a renewed passport has another one and gets its own notices. No passport number is kept here.
CREATE TABLE passport_notice (
  user_account_id UUID NOT NULL REFERENCES user_account (user_account_id),
  subject TEXT NOT NULL CHECK (subject IN ('person', 'company_representative')),
  expires_on DATE NOT NULL,
  -- 0: the passport has expired.
  step INT NOT NULL CHECK (step IN (30, 7, 1, 0)),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_account_id, subject, expires_on, step)
);
CREATE TRIGGER passport_notice_permanent BEFORE UPDATE OR DELETE ON passport_notice
  FOR EACH ROW EXECUTE FUNCTION undertaking_record_is_permanent();
