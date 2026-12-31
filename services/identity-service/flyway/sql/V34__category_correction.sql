-- Correcting whether a person's account is Iranian or not (Decision D-348). Forward-only. No existing row changes.

-- A case that no longer counts because the account changed its category. Nothing in it is erased.
ALTER TABLE verification_case DROP CONSTRAINT verification_case_status_check;
ALTER TABLE verification_case ADD CONSTRAINT verification_case_status_check CHECK (status IN (
  'not_started', 'in_progress', 'under_review', 'correction_required', 'approved', 'rejected', 'technical_failure', 'closed'));

-- A formal request, for every account whose verification has begun. The request itself changes nothing.
CREATE TABLE category_correction_request (
  category_correction_request_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference TEXT NOT NULL UNIQUE CHECK (reference ~ '^CC-[0-9A-F]{10}$'),
  user_account_id UUID NOT NULL REFERENCES user_account (user_account_id),
  from_category TEXT NOT NULL CHECK (from_category IN ('iranian_individual', 'non_iranian_individual')),
  to_category TEXT NOT NULL CHECK (to_category IN ('iranian_individual', 'non_iranian_individual')),
  reason TEXT NOT NULL CHECK (btrim(reason) <> ''),
  -- What the person can show for it, in words.
  evidence TEXT NOT NULL CHECK (btrim(evidence) <> ''),
  -- What the new category needs: names, national ID and mobile, or nationality.
  details JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'in_review', 'approved', 'declined')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (from_category <> to_category)
);
CREATE INDEX category_correction_request_account_idx ON category_correction_request (user_account_id, created_at DESC);
CREATE UNIQUE INDEX category_correction_request_open_uq ON category_correction_request (user_account_id) WHERE status IN ('received', 'in_review');

CREATE TABLE category_correction_event (
  category_correction_event_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_correction_request_id UUID NOT NULL REFERENCES category_correction_request (category_correction_request_id),
  status TEXT NOT NULL CHECK (status IN ('in_review', 'approved', 'declined')),
  operator_id TEXT NOT NULL CHECK (btrim(operator_id) <> ''),
  -- What the person reads.
  answer TEXT,
  -- What the operator checked. For operators only.
  evidence_check TEXT,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (category_correction_request_id, status),
  CONSTRAINT category_correction_event_shape_check CHECK (
    (status = 'in_review') = (answer IS NULL) AND (answer IS NULL OR btrim(answer) <> '')
    AND (status = 'approved') = (evidence_check IS NOT NULL AND btrim(evidence_check) <> ''))
);
CREATE TRIGGER category_correction_event_permanent BEFORE UPDATE OR DELETE ON category_correction_event
  FOR EACH ROW EXECUTE FUNCTION undertaking_record_is_permanent();

-- Every change that was made, with what the account said before.
CREATE TABLE account_category_change (
  account_category_change_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_account_id UUID NOT NULL REFERENCES user_account (user_account_id),
  from_category TEXT NOT NULL,
  to_category TEXT NOT NULL,
  -- NULL: the person corrected it alone before the verification began, after a code to the e-mail address.
  category_correction_request_id UUID NULL UNIQUE REFERENCES category_correction_request (category_correction_request_id),
  challenge_id UUID NULL UNIQUE REFERENCES auth_challenge (challenge_id),
  previous_national_id TEXT,
  previous_nationality TEXT,
  previous_first_name TEXT,
  previous_last_name TEXT,
  closed_case_ids UUID[] NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK (from_category <> to_category),
  CHECK (num_nonnulls(category_correction_request_id, challenge_id) = 1)
);
CREATE INDEX account_category_change_account_idx ON account_category_change (user_account_id, changed_at DESC);
CREATE TRIGGER account_category_change_permanent BEFORE UPDATE OR DELETE ON account_category_change
  FOR EACH ROW EXECUTE FUNCTION undertaking_record_is_permanent();
