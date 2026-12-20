-- Typed provider evidence for KYC/KYB human review (D-144 amendment 2026-12-21, D-140).
-- Forward-only. Stores provider-returned facts as evidence; no column encodes a threshold,
-- an automatic approval or a participation outcome (D-119, D-138 inactive).

-- Visual KYC scores (`compareLiveVideoWithNationalCard`). NUMERIC keeps the provider value exact.
-- printLiveness / replayLiveness are strings in the provider schema and stay text.
CREATE TABLE IF NOT EXISTS visual_kyc_result (
  verification_check_id UUID PRIMARY KEY REFERENCES verification_check(verification_check_id),
  face_verification NUMERIC NOT NULL,
  liveness NUMERIC NOT NULL,
  speech_similarity NUMERIC NULL,
  print_liveness TEXT NULL,
  replay_liveness TEXT NULL,
  registry_tracking_code TEXT NULL,
  recorded_at TIMESTAMPTZ NOT NULL
);

-- Provider lookup identifiers entered by the legal-entity operator for corporate verification.
-- Kept as strings (D-140). No uniqueness rule is implied.
ALTER TABLE organization ADD COLUMN IF NOT EXISTS company_national_id TEXT NULL;
ALTER TABLE organization_operator ADD COLUMN IF NOT EXISTS ceo_national_code TEXT NULL;

-- KYB lookup facts per check. Each operation stays a separate check row on its own case:
-- company information (company_kyb), board listing and member match (ceo_kyc),
-- authorized signatories (authority). A member match is not signing authority.
CREATE TABLE IF NOT EXISTS kyb_check_result (
  verification_check_id UUID PRIMARY KEY REFERENCES verification_check(verification_check_id),
  operation TEXT NOT NULL CHECK (operation IN (
    'company_info', 'board_members', 'authorized_signatories', 'membership_match'
  )),
  company_title TEXT NULL,
  registration_no TEXT NULL,
  registration_status TEXT NULL,
  registration_date TEXT NULL,
  subject_listed BOOLEAN NULL,
  subject_roles TEXT[] NULL,
  signature_categories TEXT[] NULL,
  newspaper_date TEXT NULL,
  recorded_at TIMESTAMPTZ NOT NULL
);
