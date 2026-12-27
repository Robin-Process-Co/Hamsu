-- True when the login of the Admin panel is as admin-runtime-role.sql leaves it and the audit tables
-- refuse every change: no administrative flag, no membership, no ownership, no right to delete, create
-- or alter, no UPDATE on what is only added, no way into the identity provider's database.
-- Read-only; psql variable: runtime_role.
WITH append_only(name) AS (VALUES ('admin_panel_audit'), ('admin_config_approval'), ('admin_config_draft_event'),
                                  ('admin_operator_identity')),
-- Tables of which the panel may change these columns and no other.
some_columns(name, columns) AS (VALUES
  ('admin_permission_grant', ARRAY['revoked_at']),
  ('admin_operator_account', ARRAY['keycloak_user_id', 'status', 'status_before_suspension', 'temp_credential_expires_at',
                                   'password_changed_at', 'totp_verified_at', 'status_reason', 'updated_at', 'version']))
SELECT count(*) = 1 AND bool_and(
         r.rolcanlogin AND NOT (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls)
         AND NOT EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid)
         AND NOT has_schema_privilege(r.oid, 'public', 'CREATE')
         AND NOT has_database_privilege(r.oid, current_database(), 'CREATE')
         AND NOT EXISTS (SELECT 1 FROM pg_database d WHERE d.datname = 'keycloak_admin' AND has_database_privilege(r.oid, d.oid, 'CONNECT'))
         AND NOT EXISTS (
           SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
              AND (c.relowner = r.oid
                   OR has_table_privilege(r.oid, c.oid, 'DELETE, TRUNCATE, TRIGGER, REFERENCES')
                   OR has_any_column_privilege(r.oid, c.oid, 'REFERENCES')
                   OR (c.relname IN (SELECT name FROM append_only) AND has_any_column_privilege(r.oid, c.oid, 'UPDATE'))
                   OR EXISTS (SELECT 1 FROM some_columns s JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
                               WHERE s.name = c.relname AND NOT a.attname::text = ANY (s.columns)
                                 AND has_column_privilege(r.oid, c.oid, a.attnum, 'UPDATE'))))
         -- The lifecycle of operator accounts: for every row, before INSERT and UPDATE of any column.
         AND EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_proc f ON f.oid = t.tgfoid
                      WHERE t.tgrelid = to_regclass('public.admin_operator_account') AND t.tgname = 'admin_operator_lifecycle_trg'
                        AND t.tgenabled IN ('O', 'A') AND t.tgtype = 1 + 2 + 4 + 16 AND t.tgqual IS NULL AND array_length(t.tgattr::int2[], 1) IS NULL
                        AND f.oid = to_regprocedure('public.admin_operator_lifecycle()') AND f.prosrc ~ 'RAISE EXCEPTION ''operator account: % to % is not allowed''')
         AND EXISTS (SELECT 1 FROM pg_trigger t
                      WHERE t.tgrelid = to_regclass('public.admin_operator_account') AND t.tgname = 'admin_operator_kept_trg'
                        AND t.tgenabled IN ('O', 'A') AND t.tgtype = 2 + 8 + 32 AND t.tgqual IS NULL
                        AND t.tgfoid = to_regprocedure('public.admin_append_only()'))
         AND 4 = (SELECT count(*) FROM append_only a
                    JOIN pg_trigger t ON t.tgrelid = to_regclass('public.' || a.name)
                     AND t.tgname = 'admin_append_only_trg' AND t.tgenabled IN ('O', 'A')
                     -- BEFORE, per statement, for UPDATE, DELETE and TRUNCATE, with the function that refuses.
                     AND t.tgtype = 2 + 8 + 16 + 32 AND t.tgqual IS NULL
                    JOIN pg_proc f ON f.oid = t.tgfoid AND f.oid = to_regprocedure('public.admin_append_only()')
                     AND f.prosrc ~ '^\s*BEGIN\s+RAISE EXCEPTION '
                   WHERE has_table_privilege(r.oid, t.tgrelid, 'INSERT')))
  FROM pg_roles r WHERE r.rolname = :'runtime_role';
