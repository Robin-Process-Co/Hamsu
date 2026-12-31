-- The identification inquiry: whether a national code and a birth date belong together, and whether that person is alive
-- (Decision D-344). Forward-only and additive. One row for each check of purpose `national_identity`.
ALTER TABLE provider_call_attempt DROP CONSTRAINT provider_call_attempt_step_check;
ALTER TABLE provider_call_attempt ADD CONSTRAINT provider_call_attempt_step_check
  CHECK (step IN ('mobile_match', 'company_form', 'identity_video', 'identity_inquiry'));

CREATE TABLE identity_inquiry_result (
  verification_check_id UUID PRIMARY KEY REFERENCES verification_check (verification_check_id),
  -- What was asked. A result counts only for the national code that the account names now.
  national_code TEXT NOT NULL,
  birth_date TEXT NOT NULL,
  -- What the registry answered, for the reviewer. Empty while there is no answer.
  registry_first_name TEXT,
  registry_last_name TEXT,
  life_status TEXT CHECK (life_status IN ('alive', 'deceased', 'unrecognized'))
);
