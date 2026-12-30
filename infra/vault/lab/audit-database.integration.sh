#!/usr/bin/env bash
# The database login of audit-service with what is deployed: the Compose files, migrations, policy, Agent
# configuration and provisioning script. Synthetic values only, and none is printed. GitHub Actions only: the
# cleanup removes volumes.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true ]] || { echo "refused: runs in GitHub Actions only" >&2; exit 2; }

REPO="$(cd "$(dirname "$0")/../../.." && pwd)"
export HAMSU_ROOT="$RUNNER_TEMP/audit-database" COMPOSE_PROJECT_NAME=hamsu-audit-lab
export HAMSU_POSTGRES_MAIN_IMAGE=postgres:16.16-alpine@sha256:a21b89cba8b1d2fde2c32d6bf5b50d540ab370ac05e93dfc63ad36a8893341ae HAMSU_POSTGRES_ADMIN_IMAGE=unused
mkdir -p "$HAMSU_ROOT/infra" "$HAMSU_ROOT/var/vault/keys"
cp "$REPO"/docker-compose.{dev,vault}.yml "$HAMSU_ROOT/"
cp -r "$REPO"/infra/{vault,nginx,docker,postgres} "$HAMSU_ROOT/infra/"
C=(docker compose -f "$HAMSU_ROOT/docker-compose.dev.yml" -f "$HAMSU_ROOT/docker-compose.vault.yml")
mkdir -p "$HAMSU_ROOT/infra/secrets"
head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n' >"$HAMSU_ROOT/infra/secrets/postgres_password"
docker pull -q "$HAMSU_POSTGRES_MAIN_IMAGE" >/dev/null
INIT="$HAMSU_ROOT/var/vault/keys/init.json"
OUT="$RUNNER_TEMP/audit-database.out"
trap '"${C[@]}" down -v >/dev/null 2>&1 || true' EXIT
trap 'echo "setup failed at line $LINENO" >&2; "${C[@]}" logs --tail 20 vault vault-agent-audit postgres >&2 || true' ERR
FAIL=0
check() { if [[ "$2" == "$3" ]]; then echo "PASS $1"; else echo "FAIL $1: expected [$2], got [$3]"; FAIL=1; fi; }
v() { docker exec -i -e VAULT_ADDR=http://127.0.0.1:8200 -e VAULT_TOKEN "$("${C[@]}" ps -q vault)" vault "$@"; }
owner() { "${C[@]}" exec -T postgres psql -U hamsu -d audit -v ON_ERROR_STOP=1 -qAt "$@"; }
provision() { bash "$REPO/infra/scripts/audit-database-provision.sh" "$@" >"$OUT" 2>&1; }

"${C[@]}" config --format json | python3 -c '
import json, sys
s = json.load(sys.stdin)["services"]
e = s["audit-service"]["environment"]
assert e["DATABASE_URL"] == "" and e["DATABASE_URL_FILE"] == "/run/vault-secrets/database_url", "audit-service has an address of its own"
holders = sorted(k for k, x in s.items() if any(m.get("source") == "hamsu-audit-database" for m in x.get("volumes") or []))
assert holders == ["audit-service", "vault-agent-audit"], holders'
echo "PASS audit-service has the login of its own only, and nobody else reads it"

"${C[@]}" up -d --no-deps postgres vault >/dev/null 2>&1
for _ in $(seq 1 60); do "${C[@]}" exec -T postgres psql -h 127.0.0.1 -U hamsu -d postgres -c 'SELECT 1' >/dev/null 2>&1 </dev/null && break; sleep 1; done
"${C[@]}" exec -T postgres psql -U hamsu -d postgres -Atc "SELECT 1 FROM pg_database WHERE datname = 'audit'" </dev/null | grep -q 1 \
  || "${C[@]}" exec -T postgres psql -U hamsu -d postgres -qc 'CREATE DATABASE audit' </dev/null
for file in $(ls "$REPO"/services/audit-service/flyway/sql/V*.sql | sort -V); do owner <"$file"; done
for _ in $(seq 1 30); do v status >/dev/null 2>&1 </dev/null && break; [[ $? == 2 ]] && break; sleep 1; done
v operator init -key-shares=1 -key-threshold=1 -format=json </dev/null >"$INIT"
key=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["unseal_keys_b64"][0])' "$INIT")
v operator unseal "$key" >/dev/null </dev/null
VAULT_TOKEN=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["root_token"])' "$INIT"); export VAULT_TOKEN; echo "::add-mask::$VAULT_TOKEN"
v secrets enable -path=secret kv-v2 >/dev/null </dev/null
v auth enable approle >/dev/null </dev/null

provision || { cat "$OUT"; exit 1; }
stored() { v kv get -field=url secret/dev/main/audit-database </dev/null; }
password() { stored | sed -E 's|^postgres://hamsu_audit_runtime:([0-9a-f]{64})@postgres:5432/audit$|\1|'; }
first=$(password)
check "a random password is in Vault" yes "$([[ "$first" =~ ^[0-9a-f]{64}$ ]] && echo yes)"
check "and not in the output" 0 "$(grep -cF "$first" "$OUT" || true)"
check "the file is for its reader only" 400 "$("${C[@]}" exec -T vault-agent-audit stat -c %a /run/secrets/database_url </dev/null)"
check "the agent reads nothing else" "" "$(v token capabilities "$(v write -field=token auth/approle/login role_id="$(cat "$HAMSU_ROOT/var/vault/approle-audit/role_id")" secret_id="$(cat "$HAMSU_ROOT/var/vault/approle-audit/secret_id")" </dev/null)" secret/data/dev/main/smtp </dev/null | grep -v deny || true)"

IP=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$("${C[@]}" ps -q postgres)")
as_service() { docker exec -e PGPASSWORD="$(password)" "$("${C[@]}" ps -q postgres)" psql -h "$IP" -U hamsu_audit_runtime -d audit -v ON_ERROR_STOP=1 -qAt -c "$1" 2>&1; }
allowed() { local out; if out=$(as_service "$2"); then echo "PASS $1"; else echo "FAIL $1: $out"; FAIL=1; fi; }
denied() { local out; if out=$(as_service "$2"); then echo "FAIL $1: accepted"; FAIL=1; elif grep -qE 'permission denied|must be owner' <<<"$out"; then echo "PASS $1"; else echo "FAIL $1: $out"; FAIL=1; fi; }
ADD="INSERT INTO audit_record (audit_id, \"timestamp\", actor_id, action, status, frozen_snapshot) VALUES (gen_random_uuid(), now(), 'a', 'b.c', 'success', '{}')"
allowed "a record can be added" "$ADD ON CONFLICT (audit_id) DO NOTHING"
allowed "a correction too" "INSERT INTO audit_record (audit_id, \"timestamp\", actor_id, action, status, frozen_snapshot, correction_of_audit_id) SELECT gen_random_uuid(), now(), 'a', 'b.c', 'success', '{}', audit_id FROM audit_record LIMIT 1"
allowed "records can be read" "SELECT count(*) FROM audit_record"
denied "no change" "UPDATE audit_record SET status = 'x'"
denied "no deletion" "DELETE FROM audit_record"
denied "no truncation" "TRUNCATE audit_record"
denied "no trigger switched off" "ALTER TABLE audit_record DISABLE TRIGGER ALL"
denied "no replication role" "SET session_replication_role = replica"
denied "no new table" "CREATE TABLE mine (id int)"
denied "no new role" "CREATE ROLE mine"
check "the owner sees both records" 2 "$(owner -c 'SELECT count(*) FROM audit_record' </dev/null)"

verdict() { owner -v runtime_role=hamsu_audit_runtime <"$REPO/infra/postgres/audit-runtime-role-check.sql"; }
widened() { owner -c "$2" </dev/null; check "found: $1" f "$(verdict)"; owner -c "$3" </dev/null; }
R=hamsu_audit_runtime
widened "a change of one column" "GRANT UPDATE (status) ON audit_record TO $R" "REVOKE UPDATE (status) ON audit_record FROM $R"
widened "a deletion" "GRANT DELETE ON audit_record TO $R" "REVOKE DELETE ON audit_record FROM $R"
widened "another table" "CREATE TABLE other_ci (id int); GRANT SELECT ON other_ci TO $R" "DROP TABLE other_ci"
widened "a trigger that is off" "ALTER TABLE audit_record DISABLE TRIGGER audit_record_no_truncate" "ALTER TABLE audit_record ENABLE TRIGGER audit_record_no_truncate"
check "and afterwards it is right again" t "$(verdict)"

provision || { cat "$OUT"; exit 1; }
check "a second run keeps the password" "$first" "$(password)"
provision --rotate || { cat "$OUT"; exit 1; }
check "a rotation replaces it" different "$([[ "$(password)" == "$first" ]] && echo same || echo different)"
allowed "and the new one signs in" "SELECT 1"
[[ "$FAIL" == 0 ]]
