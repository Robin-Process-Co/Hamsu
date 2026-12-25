#!/usr/bin/env bash
# Tables and login of the Admin panel's own database (D-190). Authorized Linux host only; idempotent.
# admin-runtime-provision.sh runs it at every release, before the Vault Agent delivers the files.
#
#   1. infra/postgres/admin-schema.sql as the owner of the database.
#   2. infra/postgres/admin-runtime-role.sql: the login of the panel. It cannot change an audit record.
#   3. Its address goes to Vault KV secret/dev/admin/database; the password is never printed.
#
# --rotate: new password. Recreate admin-panel afterwards; until then it holds the previous one.
# VAULT_TOKEN comes from the caller. Overridable for tests: ADMIN_PG_EXEC, ADMIN_PG_USER, VAULT_EXEC.
set -euo pipefail

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
HERE="$(cd "$(dirname "$0")/../.." && pwd)"
COMPOSE="docker compose -f $ROOT/docker-compose.dev.yml -f $ROOT/docker-compose.vault.yml"
ADMIN_PG_EXEC="${ADMIN_PG_EXEC:-$COMPOSE exec -T postgres-admin}"
ADMIN_PG_USER="${ADMIN_PG_USER:-hamsu_admin}"
VAULT_EXEC="${VAULT_EXEC:-$COMPOSE exec -T -e VAULT_ADDR=http://127.0.0.1:8200 vault}"
RUNTIME_ROLE=hamsu_admin_runtime
KV_PATH=secret/dev/admin/database
: "${VAULT_TOKEN:?set by the caller}"

ROTATE=0
case "${1:-}" in
  "") ;;
  --rotate) ROTATE=1 ;;
  *) echo "admin_database: unknown option $1" >&2; exit 2 ;;
esac
fail() { echo "admin_database: FAIL - $*" >&2; exit 1; }
vault_cli() { $VAULT_EXEC env VAULT_TOKEN="$VAULT_TOKEN" vault "$@"; }
owner_psql() { $ADMIN_PG_EXEC psql -q -At -v ON_ERROR_STOP=1 -U "$ADMIN_PG_USER" -d admin -v runtime_role="$RUNTIME_ROLE" -f -; }

owner_psql <"$HERE/infra/postgres/admin-schema.sql" >/dev/null || fail "tables of the Admin database"

password=""
if [[ "$ROTATE" == 1 ]] || ! vault_cli kv get -field=url "$KV_PATH" </dev/null >/dev/null 2>&1; then
  password=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
fi
{ printf "\\\\set runtime_password '%s'\n" "$password"; cat "$HERE/infra/postgres/admin-runtime-role.sql"; } | owner_psql >/dev/null \
  || fail "login of the Admin panel"
if [[ -n "$password" ]]; then
  printf 'postgres://%s:%s@postgres-admin:5432/admin' "$RUNTIME_ROLE" "$password" | vault_cli kv put "$KV_PATH" url=- >/dev/null \
    || fail "the new password is not in Vault; run again with --rotate"
  echo "admin_database: tables=applied login=$RUNTIME_ROLE password=rotated_into_vault"
else
  echo "admin_database: tables=applied login=$RUNTIME_ROLE password=unchanged"
fi
[[ "$(owner_psql <"$HERE/infra/postgres/admin-runtime-role-check.sql")" == t ]] || fail "the login can do more than it may, or an audit table is not protected"
echo "admin_database: PASS audit=append_only"
