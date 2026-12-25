#!/usr/bin/env bash
# access-inventory.sh against a disposable PostgreSQL: it reports roles, owners, grants and sessions,
# changes nothing, and prints no secret. CI or an isolated Linux host.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
IMAGE="postgres:16.11-alpine@sha256:4327b9fd295502f326f44153a1045a7170ddbfffed1c3829798328556cfd09e2" # as in ci.yml
P="hamsu-access-$$"
OUT=$(mktemp)
trap 'docker rm -f "$P" >/dev/null 2>&1 || true; rm -f "$OUT"' EXIT
docker run -d --name "$P" -e POSTGRES_USER=root_ci -e POSTGRES_PASSWORD=server-secret-ci "$IMAGE" >/dev/null
for _ in $(seq 1 60); do docker exec "$P" psql -h 127.0.0.1 -U root_ci -d postgres -c 'SELECT 1' >/dev/null 2>&1 && break; sleep 1; done
db() { docker exec -i "$P" psql -U root_ci -v ON_ERROR_STOP=1 -qAt "$@"; }
db -d postgres -c "CREATE ROLE app_owner NOLOGIN" -c "CREATE ROLE app_run LOGIN PASSWORD 'role-secret-ci'" -c "CREATE DATABASE app OWNER app_owner"
db -d app -c "SET ROLE app_owner; CREATE TABLE invoice (id INT, note TEXT); INSERT INTO invoice VALUES (1, 'row-content-ci'); GRANT SELECT, INSERT ON invoice TO app_run"
docker exec -d -e PGPASSWORD=role-secret-ci "$P" psql -h 127.0.0.1 -U app_run -d app -c 'SELECT pg_sleep(40)'
for _ in $(seq 1 20); do [[ "$(db -d postgres -c "SELECT count(*) FROM pg_stat_activity WHERE usename = 'app_run'")" == 1 ]] && break; sleep 0.5; done
state() { docker exec "$P" sh -c 'pg_dumpall -U root_ci | grep -v "^.\(un\)\?restrict" | sha256sum'; }
before=$(state)
MAIN_PG="docker exec -i $P psql -U root_ci" ADMIN_PG="docker exec -i $P psql -U root_ci" bash "$ROOT/infra/scripts/access-inventory.sh" | tee "$OUT"

FAIL=0
has() { if grep -qE "$1" "$OUT"; then echo "PASS $1"; else echo "FAIL missing: $1"; FAIL=1; fi; }
has '^access: main role root_ci superuser=true login=true'
has '^access: main role app_run superuser=false login=true .*member_of=-$'
has '^access: main sessions app app_run superuser=false count=1$'
has '^access: main database app owner=app_owner '
has '^access: main database app tables owner=app_owner count=1$'
has '^access: main database app grants app_run INSERT=1 SELECT=1$'
has '^access: main database app rows invoice=1$'
has '^access: admin role root_ci '
has '^access: PASS read_only=yes$'
if grep -qE 'secret-ci|row-content-ci|SCRAM|md5' "$OUT"; then echo "FAIL a secret or row content was printed"; FAIL=1; else echo "PASS nothing secret printed"; fi
if [[ "$(state)" == "$before" ]]; then echo "PASS nothing was changed"; else echo "FAIL the server changed"; FAIL=1; fi
if MAIN_PG="docker exec -i $P psql -U nobody_ci" ADMIN_PG=false bash "$ROOT/infra/scripts/access-inventory.sh" >/dev/null 2>&1; then echo "FAIL an unreadable server was accepted"; FAIL=1; else echo "PASS an unreadable server is an error"; fi
exit "$FAIL"
