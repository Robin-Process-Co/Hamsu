-- One question to the identity provider at a time for each account and step, and a limit per day (Decisions D-344 and D-140).
-- Forward-only and additive. It holds when several processes run, and after a restart. No identity data is kept here:
-- the answer itself is a verification_check.
CREATE TABLE provider_call_attempt (
  provider_call_attempt_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_account_id UUID NOT NULL REFERENCES user_account (user_account_id),
  step TEXT NOT NULL CHECK (step IN ('mobile_match', 'company_form', 'identity_video')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  -- Set right before the provider is asked. Only such an attempt counts for the limit.
  asked_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX uq_provider_call_attempt_open ON provider_call_attempt (user_account_id, step) WHERE finished_at IS NULL;
CREATE INDEX idx_provider_call_attempt_asked ON provider_call_attempt (user_account_id, step, asked_at);
