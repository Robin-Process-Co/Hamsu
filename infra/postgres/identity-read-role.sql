-- Least-privilege read role for the Admin identity read path (D-058 / D-142 / D-144 amendment).
-- Idempotent. Run against the identity database after the schema bootstrap (V37 or later):
--   psql -v ON_ERROR_STOP=1 -v read_role=hamsu_identity_read -v read_password=... -d identity -f identity-read-role.sql
-- Grants SELECT only on the tables the Admin directory, KYC queue, Finnotech readiness and e-mail delivery report read.
-- No INSERT/UPDATE/DELETE/TRUNCATE, no other table, no schema CREATE. A missing table fails the run.
\set ON_ERROR_STOP on
SELECT set_config('hamsu.read_role', :'read_role', false);
SELECT set_config('hamsu.read_password', :'read_password', false);
DO $$
DECLARE
  r text := current_setting('hamsu.read_role');
  p text := current_setting('hamsu.read_password');
BEGIN
  IF r !~ '^[a-z_][a-z0-9_]{2,62}$' THEN RAISE EXCEPTION 'invalid read role name'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
    EXECUTE format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS', r);
  END IF;
  EXECUTE format('ALTER ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS', r);
  IF p <> '' THEN EXECUTE format('ALTER ROLE %I PASSWORD %L', r, p); END IF;
  EXECUTE format('ALTER ROLE %I SET default_transaction_read_only = on', r);
  EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', r);
  EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', r);
  EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I', r);
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), r);
  EXECUTE format('GRANT USAGE ON SCHEMA public TO %I', r);
  EXECUTE format('GRANT SELECT ON TABLE %s TO %I', array_to_string(ARRAY[
    'public.user_account', 'public.iranian_national_identity', 'public.passport_document',
    'public.mobile_contact', 'public.legal_text_version', 'public.legal_text_acceptance',
    'public.organization', 'public.organization_operator', 'public.organization_membership',
    'public.organization_ceo_link', 'public.representative_authority',
    'public.verification_case', 'public.verification_check', 'public.verification_decision_audit',
    'public.visual_kyc_result', 'public.kyb_check_result', 'public.approval_mode_change'], ', '), r);
  -- Registration e-mail delivery report (D-133): the columns it shows, not the request identifiers.
  EXECUTE format('GRANT SELECT (attempt_id, recipient_email, attempted_at, status, error_code, error_detail)
    ON TABLE public.registration_email_delivery_attempt TO %I', r);
  -- The identification inquiry (D-344): what the registry answered, not the national code and birth date that were asked.
  EXECUTE format('GRANT SELECT (verification_check_id, registry_first_name, registry_last_name, life_status)
    ON TABLE public.identity_inquiry_result TO %I', r);
  -- The mark of a test account (D-362): which account and until when, not the reasons or the operators.
  EXECUTE format('GRANT SELECT (user_account_id, added_at, ends_at, ended_at, test_verified_at)
    ON TABLE public.synthetic_test_account TO %I', r);
END $$;
SELECT set_config('hamsu.read_password', '', false);
