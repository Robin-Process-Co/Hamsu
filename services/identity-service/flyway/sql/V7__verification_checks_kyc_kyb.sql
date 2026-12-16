-- KYC/KYB granular checks and related durable shapes (data-models.md §2.1B, §2.2–§2.5A, §2.6).
-- Does not invent jurisdiction checklists or Visual KYC numeric thresholds (D-119/D-123).

CREATE TABLE IF NOT EXISTS passport_document (
  passport_document_id UUID PRIMARY KEY,
  user_account_id UUID NOT NULL REFERENCES user_account(user_account_id),
  country_of_issuance TEXT NOT NULL,
  passport_number TEXT NOT NULL,
  is_current BOOLEAN NOT NULL DEFAULT TRUE,
  object_key TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  superseded_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS passport_document_composite_uq
  ON passport_document (country_of_issuance, passport_number)
  WHERE is_current = TRUE AND superseded_at IS NULL;

CREATE INDEX IF NOT EXISTS passport_document_user_idx
  ON passport_document (user_account_id);

ALTER TABLE organization ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE organization ADD COLUMN IF NOT EXISTS is_foreign BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE organization ADD COLUMN IF NOT EXISTS kyb_status TEXT NOT NULL DEFAULT 'not_started';
ALTER TABLE organization ADD COLUMN IF NOT EXISTS registration_number TEXT;

CREATE TABLE IF NOT EXISTS organization_membership (
  membership_id UUID PRIMARY KEY,
  organization_id UUID NOT NULL REFERENCES organization(organization_id),
  user_account_id UUID NOT NULL REFERENCES user_account(user_account_id),
  status TEXT NOT NULL CHECK (status IN ('active', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  UNIQUE (organization_id, user_account_id)
);

CREATE INDEX IF NOT EXISTS organization_membership_user_idx
  ON organization_membership (user_account_id);

CREATE TABLE IF NOT EXISTS organization_ceo_link (
  organization_ceo_link_id UUID PRIMARY KEY,
  organization_id UUID NOT NULL REFERENCES organization(organization_id),
  ceo_user_account_id UUID NOT NULL REFERENCES user_account(user_account_id),
  relationship_status TEXT NOT NULL CHECK (
    relationship_status IN ('pending', 'established', 'rejected', 'superseded')
  ),
  evidence_refs JSONB NULL,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS representative_authority (
  representative_authority_id UUID PRIMARY KEY,
  organization_id UUID NOT NULL REFERENCES organization(organization_id),
  user_account_id UUID NOT NULL REFERENCES user_account(user_account_id),
  status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'rejected', 'superseded')),
  is_active_v1 BOOLEAN NOT NULL DEFAULT FALSE,
  signing_authority_status TEXT NOT NULL DEFAULT 'not_established' CHECK (
    signing_authority_status IN ('not_established', 'pending', 'established', 'rejected')
  ),
  evidence_object_key TEXT NULL,
  decided_by_actor_id TEXT NULL,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS representative_authority_active_v1_uq
  ON representative_authority (organization_id)
  WHERE is_active_v1 = TRUE;

CREATE TABLE IF NOT EXISTS verification_check (
  verification_check_id UUID PRIMARY KEY,
  verification_case_id UUID NOT NULL REFERENCES verification_case(verification_case_id),
  check_purpose TEXT NOT NULL,
  provider_operation TEXT NULL,
  result TEXT NOT NULL CHECK (result IN (
    'pending', 'matched', 'mismatched', 'passed', 'failed',
    'indeterminate', 'technical_failure', 'approved', 'rejected', 'under_review'
  )),
  provider_payload_ref TEXT NULL,
  recorded_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS verification_check_case_purpose_idx
  ON verification_check (verification_case_id, check_purpose);

CREATE TABLE IF NOT EXISTS verification_document (
  verification_document_id UUID PRIMARY KEY,
  verification_case_id UUID NOT NULL REFERENCES verification_case(verification_case_id),
  document_code TEXT NOT NULL,
  object_key TEXT NOT NULL,
  content_type TEXT NULL,
  uploaded_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS verification_document_case_idx
  ON verification_document (verification_case_id);
