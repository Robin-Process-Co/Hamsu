#!/usr/bin/env bash
# Who can do what in the databases of this host. Authorized Linux host or CI; read-only.
#
# The full report (role names, flags, owners, grants, session counts; never a password, hash or row)
# goes to a file that only root can read. Deployment logs are public: they get no name and no flag,
# only how many entries differ from what this repository declares, plus the invoice count and the
# state of the contract database, which gate the financial migrations.
# The findings never stop a deployment. An unreadable server or a failed query does.
# Overridable for tests: MAIN_PG, ADMIN_PG (command prefixes that run psql), REPORT, and the declared
# names MAIN_ACCOUNT, MAIN_READER, ADMIN_ACCOUNT, ADMIN_RUNTIME.
set -euo pipefail

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
COMPOSE="${COMPOSE:-docker compose -f $ROOT/docker-compose.dev.yml -f $ROOT/docker-compose.vault.yml}"
MAIN_PG="${MAIN_PG:-$COMPOSE exec -T postgres psql -U hamsu}"
ADMIN_PG="${ADMIN_PG:-$COMPOSE exec -T postgres-admin psql -U hamsu_admin}"
REPORT="${REPORT:-$ROOT/var/backups/access-inventory.txt}"
# As declared in docker-compose.dev.yml and infra/postgres/{identity-read-role,admin-runtime-role}.sql.
MAIN_ACCOUNT="${MAIN_ACCOUNT:-hamsu}"
MAIN_READER="${MAIN_READER:-hamsu_identity_read}"
ADMIN_ACCOUNT="${ADMIN_ACCOUNT:-hamsu_admin}"
ADMIN_RUNTIME="${ADMIN_RUNTIME:-hamsu_admin_runtime}"

umask 077
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
OUT="$WORK/report"
say() { echo "$*" >>"$OUT"; }
fail() { echo "access: FAIL - $*" >&2; exit 1; }

inventory() {
  local plane="$1" pg="$2" db
  ask() { PGOPTIONS='' $pg -d "$1" -v ON_ERROR_STOP=1 -At -F ' ' -c 'SET default_transaction_read_only = on' -c "$2" </dev/null >"$WORK/answer" 2>/dev/null || touch "$WORK/failed"; sed '/^SET$/d' "$WORK/answer"; }
  [[ "$(ask postgres 'SELECT 1')" == 1 ]] || fail "the $plane database server cannot be read"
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
    ask "$db" "SELECT 'column_grants', grantee, string_agg(p || '=' || n, ' ' ORDER BY p) FROM (
        SELECT CASE a.grantee WHEN 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END AS grantee, a.privilege_type AS p, count(*) AS n
          FROM pg_attribute t JOIN pg_class c ON c.oid = t.attrelid JOIN pg_namespace s ON s.oid = c.relnamespace, aclexplode(t.attacl) a
         WHERE s.nspname NOT IN ('pg_catalog', 'information_schema') AND NOT t.attisdropped AND a.grantee <> c.relowner GROUP BY 1, 2) g GROUP BY grantee ORDER BY 2" \
      | while read -r line; do say "$plane database $db $line"; done
    # identity-service records its migrations by file name, not in a Flyway history.
    if [[ "$(ask "$db" "SELECT to_regclass('public.schema_bootstrap') IS NOT NULL")" == t ]]; then
      say "$plane database $db bootstrap_files=$(ask "$db" "SELECT count(*) FROM schema_bootstrap")"
    fi
    if [[ "$(ask "$db" "SELECT to_regclass('public.flyway_schema_history') IS NOT NULL")" == t ]]; then
      say "$plane database $db migrations=$(ask "$db" "SELECT COALESCE(max(version::int), 0) FROM flyway_schema_history WHERE success AND version IS NOT NULL") failed=$(ask "$db" "SELECT count(*) FROM flyway_schema_history WHERE NOT success")"
    fi
    if [[ "$(ask "$db" "SELECT to_regclass('public.invoice') IS NOT NULL")" == t ]]; then say "$plane database $db rows invoice=$(ask "$db" "SELECT count(*) FROM invoice")"; fi
  done
}

inventory main "$MAIN_PG"
inventory admin "$ADMIN_PG"

[[ ! -e "$WORK/failed" ]] || fail "a query was refused; the report would be incomplete"
install -m 600 "$OUT" "$REPORT.new"
mv "$REPORT.new" "$REPORT"

# differ <lines to look at> <lines that are declared>: how many are not declared.
differ() { grep -E "$1" "$OUT" | grep -cvE "$2" || true; }
compare() {
  local plane="$1" account="$2" reader="$3" privileges="$4"
  echo "access: $plane differs_from_repository" \
    "roles=$(differ "^$plane role " "^$plane role ($account superuser=t|$reader superuser=f.* createdb=f.* createrole=f.* replication=f.* bypassrls=f.* member_of=-$)")" \
    "sessions=$(differ "^$plane sessions " "^$plane sessions [^ ]+ ($account|$reader) ")" \
    "owners=$(differ "^$plane database [^ ]+ (tables )?owner=" " owner=$account( |$)")" \
    "grants=$(differ "^$plane database [^ ]+ (column_)?grants " " (column_)?grants $reader( ($privileges)=[0-9]+)+$")"
}
compare main "$MAIN_ACCOUNT" "$MAIN_READER" SELECT
compare admin "$ADMIN_ACCOUNT" "$ADMIN_RUNTIME" "SELECT|INSERT|UPDATE"
echo "access: contract_database present=$(grep -c '^main database contract owner=' "$OUT" || true) migrated=$(grep -c '^main database contract migrations=' "$OUT" || true) tables=$(sed -nE 's/^main database contract tables .*count=([0-9]+)$/\1/p' "$OUT" | awk '{n += $1} END {print n + 0}')"
echo "access: invoice_rows=$(sed -nE 's/^main database [^ ]+ rows invoice=([0-9]+)$/\1/p' "$OUT" | awk '{n += $1} END {print NR ? n : "no_table"}')"
echo "access: PASS read_only=yes"
