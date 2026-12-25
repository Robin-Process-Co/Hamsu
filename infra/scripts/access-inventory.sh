#!/usr/bin/env bash
# Who can do what in the databases of this host. Authorized Linux host or CI; read-only. Prints role
# names, flags and object counts and nothing else: no password or hash, no row, no address, and no
# state of a network service, because deployment logs can be read by others. It judges nothing and never stops a deployment by its findings; it ends
# with an error only when a server cannot be read.
# Overridable for tests: MAIN_PG, ADMIN_PG (command prefixes that run psql).
set -euo pipefail

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
COMPOSE="${COMPOSE:-docker compose -f $ROOT/docker-compose.dev.yml -f $ROOT/docker-compose.vault.yml}"
MAIN_PG="${MAIN_PG:-$COMPOSE exec -T postgres psql -U hamsu}"
ADMIN_PG="${ADMIN_PG:-$COMPOSE exec -T postgres-admin psql -U hamsu_admin}"
say() { echo "access: $*"; }

inventory() {
  local plane="$1" pg="$2" db
  ask() { PGOPTIONS='' $pg -d "$1" -v ON_ERROR_STOP=1 -At -F ' ' -c 'SET default_transaction_read_only = on' -c "$2" </dev/null | grep -v '^SET$' || true; }
  [[ "$(ask postgres 'SELECT 1')" == 1 ]] || { echo "access: FAIL — $plane database server cannot be read" >&2; exit 1; }
  ask postgres "SELECT 'role', rolname, 'superuser=' || rolsuper, 'login=' || rolcanlogin, 'createdb=' || rolcreatedb, 'createrole=' || rolcreaterole,
      'replication=' || rolreplication, 'bypassrls=' || rolbypassrls,
      'member_of=' || COALESCE((SELECT string_agg(g.rolname, ',' ORDER BY g.rolname) FROM pg_auth_members m JOIN pg_roles g ON g.oid = m.roleid WHERE m.member = r.oid), '-')
    FROM pg_roles r WHERE rolname !~ '^pg_' ORDER BY rolname" | while read -r line; do say "$plane $line"; done
  ask postgres "SELECT 'sessions', datname, usename, 'superuser=' || r.rolsuper, 'count=' || count(*)
    FROM pg_stat_activity a JOIN pg_roles r ON r.oid = a.usesysid
    WHERE backend_type = 'client backend' AND pid <> pg_backend_pid() GROUP BY datname, usename, r.rolsuper ORDER BY 2, 3" | while read -r line; do say "$plane $line"; done
  for db in $(ask postgres "SELECT datname FROM pg_database WHERE datallowconn AND NOT datistemplate ORDER BY 1"); do
    say "$plane database $db $(ask "$db" "SELECT 'owner=' || pg_get_userbyid(datdba), 'public_connect=' || (has_database_privilege('public', oid, 'CONNECT')),
        'public_schema_create=' || has_schema_privilege('public', 'public', 'CREATE') FROM pg_database WHERE datname = current_database()")"
    ask "$db" "SELECT 'tables', 'owner=' || tableowner, 'count=' || count(*) FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema') GROUP BY tableowner ORDER BY 2" \
      | while read -r line; do say "$plane database $db $line"; done
    ask "$db" "SELECT 'grants', grantee, string_agg(p || '=' || n, ' ' ORDER BY p) FROM (
        SELECT CASE a.grantee WHEN 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END AS grantee, a.privilege_type AS p, count(*) AS n
          FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace, aclexplode(c.relacl) a
         WHERE s.nspname NOT IN ('pg_catalog', 'information_schema') AND c.relkind IN ('r', 'p') AND a.grantee <> c.relowner GROUP BY 1, 2) g GROUP BY grantee ORDER BY 2" \
      | while read -r line; do say "$plane database $db $line"; done
    say "$plane database $db security_definer_functions=$(ask "$db" "SELECT count(*) FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace WHERE prosecdef AND s.nspname NOT IN ('pg_catalog', 'information_schema')")"
    if [[ "$(ask "$db" "SELECT to_regclass('public.flyway_schema_history') IS NOT NULL")" == t ]]; then
      say "$plane database $db migrations=$(ask "$db" "SELECT COALESCE(max(version::int), 0) FROM flyway_schema_history WHERE success AND version IS NOT NULL") failed=$(ask "$db" "SELECT count(*) FROM flyway_schema_history WHERE NOT success")"
    fi
    if [[ "$(ask "$db" "SELECT to_regclass('public.invoice') IS NOT NULL")" == t ]]; then say "$plane database $db rows invoice=$(ask "$db" "SELECT count(*) FROM invoice")"; fi
  done
}

inventory main "$MAIN_PG"
inventory admin "$ADMIN_PG"

say "PASS read_only=yes"
