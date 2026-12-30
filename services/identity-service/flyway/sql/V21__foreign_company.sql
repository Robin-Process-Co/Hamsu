-- What a foreign company states about itself and about the person registered as its CEO (Decisions D-209 item 3,
-- D-210 item 2, D-290). Forward-only and additive. It becomes evidence only through a reviewer's decision, and no
-- Iranian identifier is asked for. Each submission is a row of its own; the newest one counts.
CREATE TABLE foreign_company_submission (
  foreign_company_submission_id UUID PRIMARY KEY,
  organization_id UUID NOT NULL REFERENCES organization(organization_id),
  user_account_id UUID NOT NULL REFERENCES user_account(user_account_id),
  -- As printed in the registration document. The country is the one given at registration.
  registered_name TEXT NOT NULL CHECK (btrim(registered_name) <> ''),
  country_of_incorporation TEXT NOT NULL CHECK (country_of_incorporation ~ '^[A-Z]{2}$' AND country_of_incorporation <> 'IR'),
  registration_number TEXT NOT NULL CHECK (btrim(registration_number) <> ''),
  -- Free text; a reviewer assigns the authority code of the evidence rule.
  registration_authority TEXT NOT NULL CHECK (btrim(registration_authority) <> ''),
  -- The CEO's passport. Like organization_operator.ceo_national_code it is not compared with any account.
  ceo_legal_name TEXT NOT NULL CHECK (btrim(ceo_legal_name) <> ''),
  ceo_nationality_country_codes TEXT[] NOT NULL CHECK (
    cardinality(ceo_nationality_country_codes) BETWEEN 1 AND 5 AND array_position(ceo_nationality_country_codes, NULL) IS NULL),
  ceo_birth_date DATE NOT NULL,
  ceo_passport_country TEXT NOT NULL,
  ceo_passport_number TEXT NOT NULL,
  -- The last day on which the passport is valid.
  ceo_passport_expires_on DATE NOT NULL,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT foreign_company_submission_dates_check CHECK (ceo_birth_date < ceo_passport_expires_on)
);
CREATE INDEX foreign_company_submission_account_idx ON foreign_company_submission (user_account_id, submitted_at DESC);
CREATE INDEX foreign_company_submission_organization_idx ON foreign_company_submission (organization_id);
CREATE TRIGGER foreign_company_submission_immutable BEFORE UPDATE OR DELETE ON foreign_company_submission
  FOR EACH ROW EXECUTE FUNCTION trading_party_is_immutable();

-- Set when the case of the file was returned and submitted again: the file is kept and belongs to the earlier submission.
ALTER TABLE verification_document ADD COLUMN superseded_at TIMESTAMPTZ NULL;
-- One file of each kind counts for a case at a time.
CREATE UNIQUE INDEX verification_document_company_file_uq ON verification_document (verification_case_id, document_code)
  WHERE superseded_at IS NULL AND scan_status NOT IN ('infected', 'lost')
    AND document_code IN ('company_registration', 'ceo_passport', 'signing_authority');
