-- Every pair of states of an operator account, tried with the login of the panel (admin-database.test.sh).
-- Prints one line for each pair that is not as admin-operator-lifecycle.md section 6.4 says, then the count.
\set ON_ERROR_STOP on
CREATE TEMP TABLE result (pair TEXT, outcome TEXT);
CREATE FUNCTION pg_temp.step(id UUID, target TEXT) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE
  a admin_operator_account;
  returns_to TEXT;
  setup TEXT;
BEGIN
  SELECT * INTO STRICT a FROM admin_operator_account WHERE registry_id = id;
  IF target = 'suspended' THEN
    returns_to := CASE WHEN a.status IN ('setup_password', 'setup_totp', 'active') THEN a.status ELSE COALESCE(a.status_before_suspension, 'active') END;
  END IF;
  setup := COALESCE(returns_to, target);
  UPDATE admin_operator_account SET
    keycloak_user_id = COALESCE(a.keycloak_user_id, CASE WHEN target NOT IN ('provisioning', 'rejected') THEN 'kc-' || id END),
    status = target, status_before_suspension = returns_to, status_reason = 'test',
    temp_credential_expires_at = CASE WHEN setup = 'setup_password' THEN now() + interval '24 hours' END,
    password_changed_at = CASE WHEN setup IN ('setup_totp', 'active') THEN now() END,
    totp_verified_at = CASE WHEN setup = 'active' THEN now() END,
    updated_at = now(), version = a.version + 1
  WHERE registry_id = id;
END $f$;
DO $$
DECLARE
  states TEXT[] := ARRAY['provisioning', 'rejected', 'setup_password', 'setup_totp', 'active', 'suspended', 'offboarded'];
  allowed TEXT[] := ARRAY[
    'provisioning>rejected', 'provisioning>setup_password', 'provisioning>offboarded',
    'setup_password>setup_totp', 'setup_password>suspended', 'setup_password>offboarded',
    'setup_totp>active', 'setup_totp>setup_password', 'setup_totp>suspended', 'setup_totp>offboarded',
    'active>setup_password', 'active>setup_totp', 'active>suspended', 'active>offboarded',
    'suspended>active', 'suspended>offboarded',
    'provisioning>provisioning', 'setup_password>setup_password', 'setup_totp>setup_totp', 'active>active', 'suspended>suspended'];
  a TEXT; b TEXT; s TEXT; id UUID; said TEXT;
BEGIN
  FOREACH a IN ARRAY states LOOP
    FOREACH b IN ARRAY states LOOP
      id := gen_random_uuid();
      INSERT INTO admin_operator_account (registry_id, username, display_name, work_email, status, created_by, created_at, updated_at)
        VALUES (id, left('t-' || id, 40), 'Test', 'test@example.invalid', 'provisioning', 'root', now(), now());
      FOREACH s IN ARRAY CASE a WHEN 'provisioning' THEN ARRAY[]::TEXT[] WHEN 'rejected' THEN ARRAY['rejected']
          WHEN 'setup_password' THEN ARRAY['setup_password'] WHEN 'setup_totp' THEN ARRAY['setup_password', 'setup_totp']
          WHEN 'active' THEN ARRAY['setup_password', 'setup_totp', 'active']
          WHEN 'suspended' THEN ARRAY['setup_password', 'setup_totp', 'active', 'suspended']
          ELSE ARRAY['setup_password', 'offboarded'] END LOOP
        PERFORM pg_temp.step(id, s);
      END LOOP;
      BEGIN
        PERFORM pg_temp.step(id, b);
        said := 'accepted';
      EXCEPTION WHEN raise_exception THEN said := 'refused';
      END;
      INSERT INTO result VALUES (a || '>' || b, CASE WHEN (said = 'accepted') = ((a || '>' || b) = ANY (allowed)) THEN 'ok' ELSE 'wrong: ' || said END);
    END LOOP;
  END LOOP;
END $$;
SELECT pair || ' ' || outcome FROM result WHERE outcome <> 'ok';
SELECT 'pairs=' || count(*) FROM result WHERE outcome = 'ok';
