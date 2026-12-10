-- PG-identity core from data-models.md §2 (logical MVP). Physical extras only where needed for invariants.

CREATE TABLE user_account (
  user_account_id UUID PRIMARY KEY,
  keycloak_subject TEXT UNIQUE,
  account_category TEXT NOT NULL CHECK (account_category IN (
    'iranian_individual', 'non_iranian_individual', 'legal_entity_operator'
  )),
  email TEXT NOT NULL,
  email_verified_at TIMESTAMPTZ,
  password_set_at TIMESTAMPTZ,
  password_hash TEXT,
  first_name TEXT,
  last_name TEXT,
  nationality_country_code TEXT,
  registration_lifecycle TEXT NOT NULL CHECK (registration_lifecycle IN (
    'pending_email', 'pending_password', 'active_restricted', 'active', 'deactivated_incomplete'
  )),
  status TEXT NOT NULL CHECK (status IN ('active', 'disabled', 'pending')),
  is_foreign BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  deactivated_at TIMESTAMPTZ,
  deactivation_reason TEXT
);

CREATE UNIQUE INDEX user_account_email_active_uq
  ON user_account (lower(email))
  WHERE registration_lifecycle <> 'deactivated_incomplete';

CREATE INDEX user_account_lifecycle_idx ON user_account (registration_lifecycle, status);

CREATE TABLE iranian_national_identity (
  user_account_id UUID PRIMARY KEY REFERENCES user_account(user_account_id),
  national_id_number TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE UNIQUE INDEX iranian_national_id_uq ON iranian_national_identity (national_id_number);

CREATE TABLE mobile_contact (
  mobile_contact_id UUID PRIMARY KEY,
  user_account_id UUID NOT NULL REFERENCES user_account(user_account_id),
  e164_number TEXT NOT NULL,
  country_code TEXT NOT NULL,
  is_primary BOOLEAN NOT NULL DEFAULT TRUE,
  recorded_at TIMESTAMPTZ NOT NULL,
  ownership_match_status TEXT NOT NULL DEFAULT 'not_checked',
  access_verified_at TIMESTAMPTZ,
  manually_verified_at TIMESTAMPTZ,
  sms_delivery_supported BOOLEAN,
  usable_for_recovery BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE organization (
  organization_id UUID PRIMARY KEY,
  legal_name TEXT NOT NULL,
  country_of_incorporation TEXT NOT NULL,
  company_registration_info TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE organization_operator (
  user_account_id UUID PRIMARY KEY REFERENCES user_account(user_account_id),
  organization_id UUID NOT NULL REFERENCES organization(organization_id),
  ceo_full_name TEXT NOT NULL,
  ceo_identity_info TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE auth_challenge (
  challenge_id UUID PRIMARY KEY,
  purpose TEXT NOT NULL,
  user_account_id UUID REFERENCES user_account(user_account_id),
  registration_request_id UUID,
  destination_hint TEXT,
  code_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  attempt_count INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE registration_request (
  registration_request_id UUID PRIMARY KEY,
  account_category TEXT NOT NULL,
  payload JSONB NOT NULL,
  email TEXT NOT NULL,
  email_verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  completed_user_account_id UUID
);

CREATE TABLE outbox_message (
  outbox_id UUID PRIMARY KEY,
  event_id UUID NOT NULL UNIQUE,
  aggregate_id UUID NOT NULL,
  event_type TEXT NOT NULL,
  schema_version INT NOT NULL,
  payload JSONB NOT NULL,
  headers JSONB,
  status TEXT NOT NULL CHECK (status IN ('pending', 'published', 'failed')),
  created_at TIMESTAMPTZ NOT NULL,
  published_at TIMESTAMPTZ,
  attempt_count INT NOT NULL DEFAULT 0,
  last_error TEXT
);

CREATE INDEX outbox_status_created_idx ON outbox_message (status, created_at);
