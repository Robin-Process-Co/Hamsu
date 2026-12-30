-- The login of audit-service in its own database: it adds central audit records and reads them, nothing else.
-- Idempotent. Run by the owner after the migrations, in the audit database; audit-database-provision.sh does.
-- runtime_password is set only when the password is created or changed, on standard input, so that it does
-- not appear in a process list.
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
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), r);
  EXECUTE format('GRANT USAGE ON SCHEMA public TO %I', r);
  EXECUTE format('GRANT SELECT, INSERT ON audit_record TO %I', r);
END $$;
COMMIT;
