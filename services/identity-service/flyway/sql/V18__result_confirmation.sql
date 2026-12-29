-- One-time codes that confirm a competition result (Decision D-291). Forward-only and additive.
--
-- competition-service owns the window and the result. Here is only who confirmed, for which party, with
-- which number and when. A row is never changed or removed; the code itself is not stored.

-- What a code belongs to when its limits are not those of the account. NULL for every other purpose.
ALTER TABLE auth_challenge ADD COLUMN subject_id UUID NULL;
CREATE INDEX auth_challenge_subject_purpose_idx ON auth_challenge (subject_id, purpose) WHERE subject_id IS NOT NULL;

-- The first request fixes the role and the party of a confirmation.
CREATE TABLE result_confirmation (
  confirmation_id UUID PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('organizer', 'winner')),
  trading_party_id UUID NOT NULL REFERENCES trading_party (trading_party_id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE result_confirmation_request (
  result_confirmation_request_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  confirmation_id UUID NOT NULL REFERENCES result_confirmation (confirmation_id),
  user_account_id UUID NOT NULL REFERENCES user_account (user_account_id),
  -- The authority the account acted under; NULL for a person who acts for themselves.
  representative_authority_id UUID NULL REFERENCES representative_authority (representative_authority_id),
  -- The number the code went to. The contact row may change later, the evidence may not.
  mobile_e164 TEXT NOT NULL,
  challenge_id UUID NOT NULL UNIQUE REFERENCES auth_challenge (challenge_id),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (result_confirmation_request_id, confirmation_id)
);
CREATE INDEX result_confirmation_request_confirmation_idx ON result_confirmation_request (confirmation_id);

CREATE TABLE result_confirmation_evidence (
  result_confirmation_evidence_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  confirmation_id UUID NOT NULL UNIQUE,
  result_confirmation_request_id UUID NOT NULL UNIQUE,
  -- The code was used up and this row written in one transaction.
  verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (result_confirmation_request_id, confirmation_id)
    REFERENCES result_confirmation_request (result_confirmation_request_id, confirmation_id)
);

CREATE TRIGGER result_confirmation_permanent BEFORE UPDATE OR DELETE ON result_confirmation
  FOR EACH ROW EXECUTE FUNCTION undertaking_record_is_permanent();
CREATE TRIGGER result_confirmation_request_permanent BEFORE UPDATE OR DELETE ON result_confirmation_request
  FOR EACH ROW EXECUTE FUNCTION undertaking_record_is_permanent();
CREATE TRIGGER result_confirmation_evidence_permanent BEFORE UPDATE OR DELETE ON result_confirmation_evidence
  FOR EACH ROW EXECUTE FUNCTION undertaking_record_is_permanent();
