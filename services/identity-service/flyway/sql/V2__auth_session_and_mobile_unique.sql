-- data-models.md §2.1C / §2.1G — mobile uniqueness among active holders; auth_session for §14.1.

CREATE TABLE IF NOT EXISTS auth_session (
  session_id UUID PRIMARY KEY,
  user_account_id UUID NOT NULL REFERENCES user_account(user_account_id),
  keycloak_session_hint TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  last_activity_at TIMESTAMPTZ NOT NULL,
  absolute_expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revoke_reason TEXT
);

CREATE INDEX IF NOT EXISTS auth_session_user_idx
  ON auth_session (user_account_id, revoked_at);

CREATE TABLE IF NOT EXISTS terms_acceptance (
  terms_acceptance_id UUID PRIMARY KEY,
  user_account_id UUID NOT NULL REFERENCES user_account(user_account_id),
  terms_version TEXT NOT NULL,
  privacy_version TEXT NOT NULL,
  accepted_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_method_setting (
  user_account_id UUID PRIMARY KEY REFERENCES user_account(user_account_id),
  active_method TEXT NOT NULL DEFAULT 'email'
    CHECK (active_method IN ('email', 'sms', 'totp')),
  totp_enabled_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL
);

-- Mobile uniqueness among non-deactivated accounts is enforced in UniquenessService (§3.1 /
-- data-models.md §2.1C). Index supports lookups.
CREATE INDEX IF NOT EXISTS mobile_contact_e164_idx ON mobile_contact (e164_number);
