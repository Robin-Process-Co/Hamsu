-- True when the Admin read role of the identity database can log in, read the e-mail delivery report
-- and change nothing: no administrative flag, no membership, no write privilege on a table or column,
-- no new object. Read-only; psql variable: read_role.
SELECT count(*) = 1 AND bool_and(
         r.rolcanlogin AND NOT (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls)
         AND has_column_privilege(r.oid, 'public.registration_email_delivery_attempt', 'status', 'SELECT')
         AND NOT EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid)
         AND NOT has_schema_privilege(r.oid, 'public', 'CREATE')
         AND NOT EXISTS (
           SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
              AND (c.relowner = r.oid OR has_table_privilege(r.oid, c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES')
                   OR has_any_column_privilege(r.oid, c.oid, 'INSERT, UPDATE, REFERENCES'))))
  FROM pg_roles r WHERE r.rolname = :'read_role';
