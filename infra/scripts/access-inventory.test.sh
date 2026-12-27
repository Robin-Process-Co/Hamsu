#!/usr/bin/env bash
# access-inventory.sh against a disposable PostgreSQL: it reports roles, owners, grants and sessions,
# changes nothing, and keeps names and flags out of the public log. CI or an isolated Linux host.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
IMAGE="postgres:16.11-alpine@sha256:4327b9fd295502f326f44153a1045a7170ddbfffed1c3829798328556cfd09e2" # as in ci.yml
P="hamsu-access-$$"
DIR=$(mktemp -d)
OUT="$DIR/log"
trap 'docker rm -f "$P" >/dev/null 2>&1 || true; rm -rf "$DIR"' EXIT
docker run -d --name "$P" -e POSTGRES_USER=root_ci -e POSTGRES_PASSWORD=server-secret-ci "$IMAGE" >/dev/null
for _ in $(seq 1 60); do docker exec "$P" psql -h 127.0.0.1 -U root_ci -d postgres -c 'SELECT 1' >/dev/null 2>&1 && break; sleep 1; done
db() { docker exec -i "$P" psql -U root_ci -v ON_ERROR_STOP=1 -qAt "$@"; }
db -d postgres -c "CREATE ROLE app_owner NOLOGIN" -c "CREATE ROLE app_run LOGIN PASSWORD 'role-secret-ci'" -c "CREATE DATABASE app OWNER app_owner"
db -d app -c "SET ROLE app_owner; CREATE TABLE invoice (id INT, note TEXT); INSERT INTO invoice VALUES (1, 'row-content-ci'); GRANT SELECT, INSERT ON invoice TO app_run; GRANT UPDATE (note) ON invoice TO app_run; CREATE TABLE schema_bootstrap (filename TEXT); INSERT INTO schema_bootstrap VALUES ('V1')"
db -d postgres -c "CREATE DATABASE contract OWNER app_owner"
db -d contract -c "SET ROLE app_owner; CREATE TABLE flyway_schema_history (version TEXT, success BOOLEAN); INSERT INTO flyway_schema_history VALUES ('1', true)"
docker exec -d -e PGPASSWORD=role-secret-ci "$P" psql -h 127.0.0.1 -U app_run -d app -c 'SELECT pg_sleep(40)'
for _ in $(seq 1 20); do [[ "$(db -d postgres -c "SELECT count(*) FROM pg_stat_activity WHERE usename = 'app_run'")" == 1 ]] && break; sleep 0.5; done
# A failed dump must not look like "unchanged": pipefail ends the test.
state() { docker exec "$P" pg_dumpall -U root_ci | grep -v '^.\(un\)\?restrict' | sha256sum; }
before=$(state)
export REPORT="$DIR/report" MAIN_PG="docker exec -i $P psql -U root_ci" ADMIN_PG="docker exec -i $P psql -U root_ci"
SCRIPT="$ROOT/infra/scripts/access-inventory.sh"
MAIN_ACCOUNT=root_ci MAIN_READER=app_run ADMIN_ACCOUNT=nobody bash "$SCRIPT" 2>&1 | tee "$OUT"

FAIL=0
has() { if grep -qE "$2" "$1"; then echo "PASS $2"; else echo "FAIL missing: $2"; FAIL=1; fi; }
has "$REPORT" '^main role root_ci superuser=true login=true'
has "$REPORT" '^main role app_run superuser=false login=true .*member_of=-$'
has "$REPORT" '^main sessions app app_run superuser=false count=1$'
has "$REPORT" '^main database app owner=app_owner '
has "$REPORT" '^main database app tables owner=app_owner count=2$'
has "$REPORT" '^main database app grants app_run INSERT=1 SELECT=1$'
has "$REPORT" '^main database app column_grants app_run UPDATE=1$'
has "$REPORT" '^main database app bootstrap_files=1$'
has "$REPORT" '^main database app rows invoice=1$'
has "$REPORT" '^main database contract migrations=1 failed=0$'
# app_owner is not declared; app_run may only read, and has INSERT and a column UPDATE; app and contract have an undeclared owner.
has "$OUT" '^access: main differs_from_repository roles=1 sessions=0 owners=4 grants=2$'
has "$OUT" '^access: admin differs_from_repository roles=3 sessions=1 '
has "$OUT" '^access: contract_database present=1 migrated=1 tables=1$'
has "$OUT" '^access: invoice_rows=1$'
has "$OUT" '^access: PASS read_only=yes$'
[[ "$(stat -c %a "$REPORT")" == 600 ]] && echo "PASS only the owner can read the report" || { echo "FAIL report mode"; FAIL=1; }
if grep -qE 'root_ci|app_run|app_owner|superuser|bypassrls' "$OUT"; then echo "FAIL the log names a role or a flag"; FAIL=1; else echo "PASS the log names no role and no flag"; fi
if grep -qE 'secret-ci|row-content-ci|SCRAM|md5' "$OUT" "$REPORT"; then echo "FAIL a secret or row content was written"; FAIL=1; else echo "PASS nothing secret written"; fi
if [[ "$(state)" == "$before" ]]; then echo "PASS nothing was changed"; else echo "FAIL the server changed"; FAIL=1; fi
# The panel's login is declared with three privileges; a fourth one shows up.
admin_grants() { MAIN_ACCOUNT=root_ci MAIN_READER=app_run ADMIN_ACCOUNT=root_ci ADMIN_RUNTIME=app_run bash "$SCRIPT" | sed -nE 's/^access: admin .* grants=([0-9]+)$/\1/p'; }
[[ "$(admin_grants)" == 0 ]] && echo "PASS the declared rights of the panel are no difference" || { echo "FAIL declared rights of the panel"; FAIL=1; }
db -d app -c "SET ROLE app_owner; GRANT DELETE ON invoice TO app_run"
[[ "$(admin_grants)" == 1 ]] && echo "PASS another right of the panel is a difference" || { echo "FAIL another right of the panel"; FAIL=1; }
kept=$(sha256sum "$REPORT")
refused() { # name, expected message; the environment of the call is given by the caller
  local out; if out=$(bash "$SCRIPT" 2>&1); then echo "FAIL $1: accepted"; FAIL=1
  elif grep -q "access: FAIL - $2" <<<"$out"; then echo "PASS $1"; else echo "FAIL $1: $out"; FAIL=1; fi; }
ADMIN_PG="docker exec -i $P psql -U nobody_ci" refused "an unreadable server is an error" "the admin database server cannot be read"
MAIN_PG="docker exec -i $P psql -U app_run" refused "a refused query is an error" "a query was refused"
[[ "$(sha256sum "$REPORT")" == "$kept" ]] && echo "PASS a failed run keeps the last report" || { echo "FAIL the last report was lost"; FAIL=1; }
exit "$FAIL"
