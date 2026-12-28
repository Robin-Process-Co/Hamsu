-- Tables of the Admin database (data-models.md section 1). Idempotent and additive.
-- Applied by the owner of the database at every release (infra/scripts/admin-database-provision.sh).
-- The panel itself has no right to create or change a table: see admin-runtime-role.sql.
\set ON_ERROR_STOP on
SET client_min_messages = warning;
-- A release must not wait behind a long transaction and hold up the panel meanwhile.
SET lock_timeout = '10s';
BEGIN;

CREATE TABLE IF NOT EXISTS admin_panel_audit (
  panel_audit_id UUID PRIMARY KEY,
  timestamp TIMESTAMPTZ NOT NULL,
  admin_actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target_resource_id TEXT NULL,
  ip_address TEXT NULL,
  status TEXT NOT NULL,
  detail JSONB NULL
);
CREATE INDEX IF NOT EXISTS admin_panel_audit_ts_idx ON admin_panel_audit (timestamp);
CREATE INDEX IF NOT EXISTS admin_panel_audit_actor_idx ON admin_panel_audit (admin_actor_id, timestamp);

CREATE TABLE IF NOT EXISTS admin_super_admin_singleton (
  singleton_key TEXT PRIMARY KEY CHECK (singleton_key = 'super_admin'),
  keycloak_user_id TEXT NOT NULL UNIQUE,
  username TEXT NOT NULL,
  password_changed_at TIMESTAMPTZ NULL,
  totp_verified_at TIMESTAMPTZ NULL,
  recovery_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_auth_session (
  session_id UUID PRIMARY KEY,
  keycloak_user_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('setup_password', 'setup_totp', 'active')),
  created_at TIMESTAMPTZ NOT NULL,
  last_activity_at TIMESTAMPTZ NOT NULL,
  absolute_expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NULL,
  pending_totp_secret_ciphertext TEXT NULL,
  refresh_token_ciphertext TEXT NULL,
  access_token_ciphertext TEXT NULL,
  username TEXT NULL
);
CREATE INDEX IF NOT EXISTS admin_auth_session_user_idx
  ON admin_auth_session (keycloak_user_id, revoked_at);

-- Additive for existing Admin DBs created before operator-session username support (D-129/D-133).
ALTER TABLE admin_auth_session ADD COLUMN IF NOT EXISTS username TEXT;

-- Whose session it is (admin-operator-lifecycle.md section 6.3). No default: a row that does not say so
-- must not count as the Super Admin.
ALTER TABLE admin_auth_session ADD COLUMN IF NOT EXISTS principal_kind TEXT NULL
  CHECK (principal_kind IN ('super_admin', 'operator'));

-- Operator accounts (D-164; admin-operator-lifecycle.md sections 6.3 and 6.4). No password, TOTP secret
-- or person identifier is stored here.
CREATE TABLE IF NOT EXISTS admin_operator_account (
  registry_id UUID PRIMARY KEY,
  keycloak_user_id TEXT NULL UNIQUE,
  username TEXT NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9._-]{3,64}$'),
  display_name TEXT NOT NULL CHECK (btrim(display_name) <> ''),
  work_email TEXT NOT NULL CHECK (btrim(work_email) <> ''),
  status TEXT NOT NULL CHECK (status IN
    ('provisioning', 'rejected', 'setup_password', 'setup_totp', 'active', 'suspended', 'offboarded')),
  status_before_suspension TEXT NULL CHECK (status_before_suspension IN ('setup_password', 'setup_totp', 'active')),
  temp_credential_expires_at TIMESTAMPTZ NULL,
  password_changed_at TIMESTAMPTZ NULL,
  totp_verified_at TIMESTAMPTZ NULL,
  status_reason TEXT NULL,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  version INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT admin_operator_suspension_ck CHECK ((status = 'suspended') = (status_before_suspension IS NOT NULL)),
  CONSTRAINT admin_operator_idp_user_ck CHECK (status IN ('provisioning', 'rejected') OR keycloak_user_id IS NOT NULL),
  CONSTRAINT admin_operator_reason_ck CHECK (status NOT IN ('suspended', 'offboarded') OR btrim(COALESCE(status_reason, '')) <> ''),
  -- The setup steps that are done, for a suspended account those it returns to.
  CONSTRAINT admin_operator_setup_ck CHECK (CASE COALESCE(status_before_suspension, status)
    WHEN 'setup_password' THEN password_changed_at IS NULL AND temp_credential_expires_at IS NOT NULL
    -- An earlier verification does not count: active needs a code verified after this step began.
    WHEN 'setup_totp' THEN password_changed_at IS NOT NULL AND totp_verified_at IS NULL
    WHEN 'active' THEN password_changed_at IS NOT NULL AND totp_verified_at IS NOT NULL
    ELSE TRUE END)
);
CREATE INDEX IF NOT EXISTS admin_operator_account_status_idx ON admin_operator_account (status, created_at DESC);

-- identity-service holds the claim of a person (D-165); this row refers to it. hint: last characters only.
CREATE TABLE IF NOT EXISTS admin_operator_identity (
  registry_id UUID NOT NULL REFERENCES admin_operator_account (registry_id),
  kind TEXT NOT NULL CHECK (kind IN ('national_id', 'passport')),
  claim_id UUID NOT NULL UNIQUE,
  hint TEXT NOT NULL CHECK (length(hint) BETWEEN 1 AND 3),
  PRIMARY KEY (registry_id, kind)
);

-- Failed sign-ins per name and source address (O-6), besides the lockout of the identity provider.
-- The name is kept as a keyed hash (HMAC-SHA-256): people type passwords into the wrong field.
CREATE TABLE IF NOT EXISTS admin_login_throttle (
  username_sha256 TEXT NOT NULL CHECK (username_sha256 ~ '^[0-9a-f]{64}$'),
  source_ip TEXT NOT NULL,
  failures INTEGER NOT NULL CHECK (failures >= 0),
  last_failure_at TIMESTAMPTZ NOT NULL,
  blocked_until TIMESTAMPTZ NULL,
  PRIMARY KEY (username_sha256, source_ip)
);

CREATE TABLE IF NOT EXISTS admin_login_challenge (
  challenge_id UUID PRIMARY KEY,
  username TEXT NOT NULL,
  password_ciphertext TEXT NOT NULL,
  keycloak_user_id TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ NULL
);
CREATE INDEX IF NOT EXISTS admin_login_challenge_expiry_idx
  ON admin_login_challenge (expires_at);

-- Non-secret SMTP connection settings only (D-128). Passwords live in approved secret file.
CREATE TABLE IF NOT EXISTS admin_smtp_settings (
  settings_key TEXT PRIMARY KEY CHECK (settings_key = 'default'),
  host TEXT NOT NULL,
  port INTEGER NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  from_address TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL,
  updated_by TEXT NOT NULL
);

-- Explicit D-129 grants (and future catalog keys). Holding a grant ≠ right to grant onward.
CREATE TABLE IF NOT EXISTS admin_permission_grant (
  grant_id UUID PRIMARY KEY,
  grantee_keycloak_user_id TEXT NOT NULL,
  permission_key TEXT NOT NULL,
  granted_by_keycloak_user_id TEXT NOT NULL,
  granted_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NULL
);
CREATE INDEX IF NOT EXISTS admin_permission_grant_active_idx
  ON admin_permission_grant (grantee_keycloak_user_id, permission_key)
  WHERE revoked_at IS NULL;

-- Latest Finnotech token check per scope and credential version (D-139 readiness).
-- Holds outcomes only; never a token, secret or caller national ID.
CREATE TABLE IF NOT EXISTS admin_finnotech_service_check (
  scope TEXT NOT NULL,
  credential_version INTEGER NOT NULL,
  environment TEXT NOT NULL CHECK (environment IN ('sandbox', 'production')),
  credential_check TEXT NOT NULL CHECK (credential_check IN ('succeeded', 'failed')),
  scope_entitled TEXT NOT NULL CHECK (scope_entitled IN ('yes', 'no', 'unknown')),
  reason TEXT NULL,
  checked_at TIMESTAMPTZ NOT NULL,
  checked_by TEXT NOT NULL,
  PRIMARY KEY (scope, credential_version, environment)
);

-- Configuration drafts and approvals (data-models.md §1.1, §1.2; Decisions D-057, D-153).
-- Published values never live here: they exist only in config-service.
CREATE TABLE IF NOT EXISTS admin_config_draft (
  draft_id UUID PRIMARY KEY,
  setting_key TEXT NOT NULL,
  draft_payload JSONB NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'pending_approval', 'approved', 'rejected', 'published', 'superseded', 'withdrawn')),
  created_by_admin_actor_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  published_config_version_id UUID NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  author_ids JSONB NOT NULL,
  base_version_no BIGINT NOT NULL CHECK (base_version_no >= 0),
  publication_id UUID NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS admin_config_draft_open_idx
  ON admin_config_draft (setting_key)
  WHERE status IN ('draft', 'pending_approval', 'approved', 'rejected');
CREATE INDEX IF NOT EXISTS admin_config_draft_updated_idx ON admin_config_draft (updated_at DESC);

CREATE TABLE IF NOT EXISTS admin_config_approval (
  approval_id UUID PRIMARY KEY,
  draft_id UUID NOT NULL REFERENCES admin_config_draft (draft_id),
  approver_admin_actor_id TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected')),
  justification TEXT NULL,
  decided_at TIMESTAMPTZ NOT NULL,
  draft_revision INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS admin_config_approval_draft_idx ON admin_config_approval (draft_id, decided_at DESC);
-- Decision D-160: every action on a draft, written in the transaction that performs it.
CREATE TABLE IF NOT EXISTS admin_config_draft_event (
  event_id UUID PRIMARY KEY,
  draft_id UUID NOT NULL REFERENCES admin_config_draft (draft_id),
  draft_revision INT NOT NULL,
  action TEXT NOT NULL,
  admin_actor_id TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  value JSONB NULL,
  previous_value JSONB NULL,
  note TEXT NULL
);
CREATE INDEX IF NOT EXISTS admin_config_draft_event_draft_idx ON admin_config_draft_event (draft_id, occurred_at);

-- Records of what administrators did can be added and never changed: not by the panel, which has no
-- such privilege, and not by a mistake of the owner either. TRUNCATE does not fire row triggers, so
-- the trigger is one per statement.
CREATE OR REPLACE FUNCTION admin_append_only() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END $f$;
CREATE OR REPLACE TRIGGER admin_append_only_trg
  BEFORE UPDATE OR DELETE OR TRUNCATE ON admin_panel_audit
  FOR EACH STATEMENT EXECUTE FUNCTION admin_append_only();
CREATE OR REPLACE TRIGGER admin_append_only_trg
  BEFORE UPDATE OR DELETE OR TRUNCATE ON admin_config_approval
  FOR EACH STATEMENT EXECUTE FUNCTION admin_append_only();
CREATE OR REPLACE TRIGGER admin_append_only_trg
  BEFORE UPDATE OR DELETE OR TRUNCATE ON admin_config_draft_event
  FOR EACH STATEMENT EXECUTE FUNCTION admin_append_only();
-- The lifecycle of an operator account, whoever writes. Every change counts the version up by one, so
-- that a writer who read an older state is refused.
-- The search path is fixed: a temporary table of the writer must not stand in for one of these.
CREATE OR REPLACE FUNCTION admin_operator_lifecycle() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public, pg_temp AS $f$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'provisioning' OR NEW.version <> 0
       OR num_nonnulls(NEW.keycloak_user_id, NEW.password_changed_at, NEW.totp_verified_at, NEW.temp_credential_expires_at) > 0 THEN
      RAISE EXCEPTION 'operator account: a new account starts in provisioning';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status IN ('rejected', 'offboarded') THEN
    RAISE EXCEPTION 'operator account: % is final', OLD.status;
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'operator account: the version must increase by one';
  END IF;
  IF (NEW.registry_id, NEW.username, NEW.created_by, NEW.created_at) IS DISTINCT FROM (OLD.registry_id, OLD.username, OLD.created_by, OLD.created_at)
     OR (OLD.keycloak_user_id IS NOT NULL AND NEW.keycloak_user_id IS DISTINCT FROM OLD.keycloak_user_id) THEN
    RAISE EXCEPTION 'operator account: its identity cannot be changed';
  END IF;
  IF NEW.keycloak_user_id IS DISTINCT FROM OLD.keycloak_user_id
     AND EXISTS (SELECT 1 FROM public.admin_super_admin_singleton s WHERE s.keycloak_user_id = NEW.keycloak_user_id) THEN
    RAISE EXCEPTION 'operator account: this user is the Super Admin';
  END IF;
  -- In parentheses: PL/pgSQL ends the condition of IF at the first THEN outside them.
  IF NOT (CASE
    -- While suspended, a recovery may only send the account back to a new password or a new second factor.
    WHEN NEW.status = 'suspended' AND OLD.status = 'suspended' THEN
      NEW.status_before_suspension IN (OLD.status_before_suspension, 'setup_password')
      OR (OLD.status_before_suspension = 'active' AND NEW.status_before_suspension = 'setup_totp')
    WHEN NEW.status = OLD.status THEN TRUE
    WHEN NEW.status = 'suspended' THEN
      OLD.status IN ('setup_password', 'setup_totp', 'active') AND NEW.status_before_suspension IS NOT DISTINCT FROM OLD.status
    WHEN OLD.status = 'suspended' THEN NEW.status IN (OLD.status_before_suspension, 'offboarded')
    WHEN NEW.status = 'offboarded' THEN TRUE
    WHEN OLD.status = 'provisioning' THEN NEW.status IN ('rejected', 'setup_password')
    WHEN OLD.status = 'setup_password' THEN NEW.status = 'setup_totp'
    WHEN OLD.status = 'setup_totp' THEN NEW.status IN ('active', 'setup_password')
    WHEN OLD.status = 'active' THEN NEW.status IN ('setup_password', 'setup_totp')
    ELSE FALSE END) THEN
    RAISE EXCEPTION 'operator account: % to % is not allowed', OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END $f$;
CREATE OR REPLACE TRIGGER admin_operator_lifecycle_trg
  BEFORE INSERT OR UPDATE ON admin_operator_account
  FOR EACH ROW EXECUTE FUNCTION admin_operator_lifecycle();
-- Accounts and their references to a claim are kept (O-7).
CREATE OR REPLACE TRIGGER admin_operator_kept_trg
  BEFORE DELETE OR TRUNCATE ON admin_operator_account
  FOR EACH STATEMENT EXECUTE FUNCTION admin_append_only();
CREATE OR REPLACE TRIGGER admin_append_only_trg
  BEFORE UPDATE OR DELETE OR TRUNCATE ON admin_operator_identity
  FOR EACH STATEMENT EXECUTE FUNCTION admin_append_only();

-- Replaced by the append-only trigger, which also covers TRUNCATE.
DROP TRIGGER IF EXISTS admin_config_draft_event_append_only_trg ON admin_config_draft_event;
DROP FUNCTION IF EXISTS admin_config_draft_event_append_only();

COMMIT;
