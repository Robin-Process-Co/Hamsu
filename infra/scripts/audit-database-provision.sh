#!/usr/bin/env bash
# The database login of audit-service. Authorized Linux host only. Idempotent; no secret is printed.
# deploy-vps runs it at every release, after the migrations and after Vault is up.
#
#   1. Policy audit-database-read and AppRole audit-database: read on the address of this login, nothing else.
#   2. infra/postgres/audit-runtime-role.sql: a login that adds and reads audit records. Its address goes to
#      Vault KV secret/dev/main/audit-database.
#   3. vault-agent-audit, then a wait until the file it writes holds the value of Vault.
#
# --rotate: new password. audit-service opens its connections with the file it finds then: recreate it afterwards.
set -euo pipefail

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
HERE="$(cd "$(dirname "$0")/../.." && pwd)"
COMPOSE="$(HAMSU_ROOT="$ROOT" bash "$(dirname "${BASH_SOURCE[0]}")/compose-files.sh")"
APPROLE_DIR="$ROOT/var/vault/approle-audit"
APPROLE="auth/approle/role/audit-database"
RUNTIME_ROLE=hamsu_audit_runtime
KV_PATH=secret/dev/main/audit-database
fail() { echo "audit_database: FAIL - $*" >&2; exit 1; }
ROTATE=0
case "${1:-}" in
  "") ;;
  --rotate) ROTATE=1 ;;
  *) echo "audit_database: unknown option $1" >&2; exit 2 ;;
esac

if [[ -z "${VAULT_TOKEN:-}" ]]; then
  INIT="$ROOT/var/vault/keys/init.json"
  [[ -r "$INIT" ]] || fail "VAULT_TOKEN unset and $INIT unreadable"
  VAULT_TOKEN=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["root_token"])' "$INIT")
fi
# Passed by name, so the token is in no process list.
export VAULT_TOKEN
VAULT_CID=$($COMPOSE ps -q vault </dev/null)
[[ -n "$VAULT_CID" ]] || fail "vault container not found"
vault_cli() { docker exec -i -e VAULT_ADDR=http://127.0.0.1:8200 -e VAULT_TOKEN "$VAULT_CID" vault "$@"; }
vault_cli status >/dev/null 2>&1 </dev/null || fail "vault sealed or unreachable"
owner_psql() { $COMPOSE exec -T postgres psql -q -At -v ON_ERROR_STOP=1 -U hamsu -d audit -v runtime_role="$RUNTIME_ROLE" -f -; }

vault_cli policy write audit-database-read - <"$HERE/infra/vault/policies/audit-database-read.hcl" >/dev/null || fail "policy"
vault_cli write "$APPROLE" token_policies=audit-database-read token_ttl=15m token_max_ttl=1h secret_id_ttl=0 </dev/null >/dev/null || fail "AppRole"

# Over the network address, because the server trusts its own loopback. The password goes in on standard input.
signs_in() {
  [[ "$1" =~ ^[0-9a-f]{64}$ ]] || return 1
  $COMPOSE exec -T postgres sh -c 'read -r PGPASSWORD; export PGPASSWORD
    psql -At -h "$(hostname -i | cut -d" " -f1)" -U "$1" -d audit -c "SELECT 1"' sh "$RUNTIME_ROLE" <<<"$1" >/dev/null 2>&1
}
stored=$(vault_cli kv get -field=url "$KV_PATH" </dev/null 2>/dev/null || true)
stored=$(sed -nE "s|^postgres://$RUNTIME_ROLE:([0-9a-f]{64})@postgres:5432/audit\$|\1|p" <<<"$stored")
stored_works() { local i; for i in 1 2 3; do ! signs_in "$stored" || return 0; [[ -n "$stored" ]] || return 1; sleep 2; done; return 1; }

# Vault comes first: if it refuses, the login is unchanged; if the database refuses after that, the next run
# ends up here again.
password="" state=unchanged
if [[ "$ROTATE" == 1 ]] || ! stored_works; then
  password=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
  printf 'postgres://%s:%s@postgres:5432/audit' "$RUNTIME_ROLE" "$password" | vault_cli kv put "$KV_PATH" url=- >/dev/null \
    || fail "Vault did not take the new password; the previous one is still in use"
  state=new
fi
{ printf "\\\\set runtime_password '%s'\n" "$password"; cat "$HERE/infra/postgres/audit-runtime-role.sql"; } | owner_psql >/dev/null \
  || fail "the login; run again"
signs_in "${password:-$stored}" || fail "the login does not work with the password in Vault; run again"
[[ "$(owner_psql <"$HERE/infra/postgres/audit-runtime-role-check.sql")" == t ]] || fail "the login can do more than it may, or the record is not protected"

umask 077
mkdir -p "$APPROLE_DIR"
vault_cli read -field=role_id "$APPROLE/role-id" </dev/null >"$APPROLE_DIR/role_id"
[[ -s "$APPROLE_DIR/secret_id" ]] || vault_cli write -field=secret_id -f "$APPROLE/secret-id" </dev/null >"$APPROLE_DIR/secret_id"
$COMPOSE up -d --force-recreate --no-deps vault-agent-audit >/dev/null 2>&1 </dev/null || fail "the agent did not start"
# A file of an earlier run survives in the volume, so it is compared with Vault, by hash. Nothing has no hash.
hash_of() { python3 -c 'import hashlib, sys; v = sys.stdin.buffer.read().strip(); print(hashlib.sha256(v).hexdigest() if v else "")'; }
delivered() {
  local file; file=$($COMPOSE exec -T vault-agent-audit cat /run/secrets/database_url </dev/null 2>/dev/null | hash_of)
  [[ -n "$file" && "$file" == "$(vault_cli kv get -field=url "$KV_PATH" </dev/null 2>/dev/null | hash_of)" ]]
}
for _ in $(seq 1 60); do delivered && break; sleep 1; done
delivered || fail "the agent did not deliver the address"
unset VAULT_TOKEN
echo "audit_database: PASS login=$RUNTIME_ROLE password=$state record=append_only"
