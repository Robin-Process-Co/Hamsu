-- The login of the Admin panel in its own database (D-190): it works with the panel's rows and can
-- neither change nor delete an audit record, and has no right to delete, create or alter anything.
-- Idempotent. Run by the owner after admin-schema.sql, in the Admin database:
--   psql -v ON_ERROR_STOP=1 -v runtime_role=hamsu_admin_runtime -d admin -f admin-runtime-role.sql
-- runtime_password is set only when the password is created or changed, on standard input
-- (admin-database-provision.sh), so that it does not appear in a process list.
\set ON_ERROR_STOP on
\if :{?runtime_password}
\else
  \set runtime_password ''
\endif
BEGIN;
SELECT set_config('hamsu.runtime_role', :'runtime_role', true) IS NOT NULL AS role_named,
       set_config('hamsu.runtime_password', :'runtime_password', true) IS NOT NULL AS password_named;
DO $$
DECLARE
  r text := current_setting('hamsu.runtime_role');
  p text := current_setting('hamsu.runtime_password');
BEGIN
  IF r !~ '^[a-z_][a-z0-9_]{2,62}$' OR r = current_user THEN RAISE EXCEPTION 'invalid runtime role name'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('CREATE ROLE %I', r); END IF;
  EXECUTE format('ALTER ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS', r);
  IF p <> '' THEN EXECUTE format('ALTER ROLE %I PASSWORD %L', r, p); END IF;

  EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', r);
  EXECUTE format('REVOKE ALL ON SCHEMA public FROM %I', r);
  REVOKE CREATE ON SCHEMA public FROM PUBLIC;
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), r);
  EXECUTE format('GRANT USAGE ON SCHEMA public TO %I', r);

  -- Working state: rows are ended or replaced, never deleted.
  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON admin_super_admin_singleton, admin_auth_session,
    admin_login_challenge, admin_smtp_settings, admin_finnotech_service_check, admin_config_draft, admin_login_throttle TO %I', r);
  -- An operator account moves through its lifecycle. Whose account it is stays as it was written.
  EXECUTE format('GRANT SELECT, INSERT, UPDATE (keycloak_user_id, status, status_before_suspension,
    temp_credential_expires_at, password_changed_at, totp_verified_at, status_reason, updated_at, version)
    ON admin_operator_account TO %I', r);
  -- A permission grant can be ended. Who got what from whom, and when, stays as it was written.
  EXECUTE format('GRANT SELECT, INSERT, UPDATE (revoked_at) ON admin_permission_grant TO %I', r);
  -- What administrators did: added and read.
  EXECUTE format('GRANT SELECT, INSERT ON admin_panel_audit, admin_config_approval, admin_config_draft_event,
    admin_operator_identity TO %I', r);

  -- The identity provider of the administrators keeps its accounts on the same server.
  IF EXISTS (SELECT 1 FROM pg_database WHERE datname = 'keycloak_admin') THEN
    REVOKE CONNECT ON DATABASE keycloak_admin FROM PUBLIC;
  END IF;
END $$;
COMMIT;
