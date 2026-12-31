-- True when the login of audit-service is as audit-runtime-role.sql leaves it and the record refuses every
-- change by itself: no administrative flag, no membership, no ownership, on audit_record SELECT and INSERT
-- only, on any other table nothing. Read-only; psql variable: runtime_role.
SELECT count(*) = 1 AND bool_and(
         r.rolcanlogin AND NOT (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls)
         AND NOT EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid)
         AND NOT EXISTS (SELECT 1 FROM pg_database d WHERE d.datdba = r.oid)
         AND NOT has_schema_privilege(r.oid, 'public', 'CREATE')
         AND NOT has_database_privilege(r.oid, current_database(), 'CREATE, TEMPORARY')
         AND has_table_privilege(r.oid, 'public.audit_record', 'SELECT')
         AND has_table_privilege(r.oid, 'public.audit_record', 'INSERT')
         AND NOT EXISTS (
           SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
              AND (c.relowner = r.oid
                   OR has_table_privilege(r.oid, c.oid, 'UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES')
                   OR has_any_column_privilege(r.oid, c.oid, 'UPDATE, REFERENCES')
                   OR (c.relname <> 'audit_record' AND has_any_column_privilege(r.oid, c.oid, 'SELECT, INSERT'))))
         -- Row trigger before UPDATE and DELETE, statement trigger before TRUNCATE, with the function that refuses.
         AND 2 = (SELECT count(*) FROM pg_trigger t JOIN pg_proc f ON f.oid = t.tgfoid
                   WHERE t.tgrelid = 'public.audit_record'::regclass AND t.tgenabled IN ('O', 'A') AND t.tgqual IS NULL AND t.tgattr::text = ''
                     AND ((t.tgname = 'audit_record_no_change' AND t.tgtype = 1 + 2 + 8 + 16) OR (t.tgname = 'audit_record_no_truncate' AND t.tgtype = 2 + 32))
                     AND f.oid = to_regprocedure('public.audit_record_is_permanent()') AND f.prosrc ~ '^\s*BEGIN\s+RAISE EXCEPTION '))
  FROM pg_roles r WHERE r.rolname = :'runtime_role';
