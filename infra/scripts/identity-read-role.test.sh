#!/usr/bin/env bash
# identity-read-role.sql against a disposable PostgreSQL, tested through a real login of the role:
# the Admin panel reads the e-mail delivery report with it and can change nothing.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SQL="$ROOT/infra/postgres/identity-read-role.sql"
P="hamsu-identity-read-$$"
trap 'docker rm -f "$P" >/dev/null 2>&1 || true' EXIT
docker run -d --name "$P" -e POSTGRES_USER=root_ci -e POSTGRES_PASSWORD=root-ci -e POSTGRES_DB=identity \
  postgres:16.16-alpine@sha256:a21b89cba8b1d2fde2c32d6bf5b50d540ab370ac05e93dfc63ad36a8893341ae >/dev/null
for _ in $(seq 1 60); do docker exec "$P" psql -h 127.0.0.1 -U root_ci -d identity -c 'SELECT 1' >/dev/null 2>&1 && break; sleep 1; done
root() { docker exec -i "$P" psql -U root_ci -d identity -v ON_ERROR_STOP=1 -qAt "$@"; }
# The tables of the full-read list are placeholders; the report table is the real migration.
grep -oE "'public\.[a-z_]+'" "$SQL" | tr -d "'" | while read -r t; do echo "CREATE TABLE $t (id INT);"; done | root
root <"$ROOT/services/identity-service/flyway/sql/V5__registration_email_delivery_attempt.sql"
root -c "CREATE TABLE unlisted (id INT)"
root -c "CREATE TABLE identity_inquiry_result (verification_check_id INT, national_code TEXT, birth_date TEXT, registry_first_name TEXT, registry_last_name TEXT, life_status TEXT)"
root -c "CREATE TABLE synthetic_test_account (user_account_id INT, added_at INT, ends_at INT, ended_at INT, test_verified_at INT, reason TEXT, added_by TEXT)"
for _ in 1 2; do root -v read_role=reader_ci -v read_password=reader-ci <"$SQL" >/dev/null; done

FAIL=0
as_reader() { docker exec -e PGPASSWORD=reader-ci -e PGOPTIONS='-c default_transaction_read_only=off' "$P" psql -h 127.0.0.1 -U reader_ci -d identity -v ON_ERROR_STOP=1 -qAt -c "$1" 2>&1; }
allowed() { if as_reader "$2" >/dev/null; then echo "PASS $1"; else echo "FAIL $1"; FAIL=1; fi; }
denied() { local out; if out=$(as_reader "$2"); then echo "FAIL $1: accepted"; FAIL=1; elif grep -qE 'permission denied|must be owner' <<<"$out"; then echo "PASS $1"; else echo "FAIL $1: $out"; FAIL=1; fi; }
T=registration_email_delivery_attempt
# The column list of the report itself, so that a column added there without a grant fails here.
columns=$(sed -nE 's/^ *`SELECT (attempt_id, .*)$/\1/p' "$ROOT/admin/src/lib/registration-email-delivery.ts")
[[ "$columns" =~ ^[a-z_]+(,\ [a-z_]+)+$ ]] || { echo "FAIL the query of the report was not found"; exit 1; }
allowed "the report columns are readable" "SELECT $columns FROM $T"
allowed "the report can count" "SELECT COUNT(*) FROM $T"
allowed "a directory table is readable" "SELECT * FROM user_account"
denied "the request identifiers are not readable" "SELECT challenge_id FROM $T"
allowed "the answer of the registry is readable" "SELECT verification_check_id, registry_first_name, registry_last_name, life_status FROM identity_inquiry_result"
denied "the birth date that was asked is not readable" "SELECT birth_date FROM identity_inquiry_result"
denied "nor the national code" "SELECT national_code FROM identity_inquiry_result"
allowed "the mark of a test account is readable" "SELECT user_account_id, added_at, ends_at, ended_at, test_verified_at FROM synthetic_test_account"
denied "its reason is not readable" "SELECT reason FROM synthetic_test_account"
denied "an unlisted table is not readable" "SELECT * FROM unlisted"
denied "no insert" "INSERT INTO $T (attempt_id) VALUES (gen_random_uuid())"
denied "no update" "UPDATE $T SET status = 'x'"
denied "no delete" "DELETE FROM $T"
denied "no truncate" "TRUNCATE user_account"
denied "no trigger change" "ALTER TABLE user_account DISABLE TRIGGER ALL"
denied "no new table" "CREATE TABLE mine (id INT)"
denied "no privileged setting" "SET session_replication_role = replica"

# The check that every deployment runs: true for the role as provisioned, false after any widening.
verdict() { root -v read_role=reader_ci <"$ROOT/infra/postgres/identity-read-role-check.sql"; }
expect() { if [[ "$(verdict)" == "$2" ]]; then echo "PASS check: $1"; else echo "FAIL check: $1"; FAIL=1; fi; }
widened() { root -c "$2"; expect "$1" f; root -c "$3"; expect "$1, taken back" t; }
expect "the provisioned role" t
widened "a table write" "GRANT INSERT ON user_account TO reader_ci" "REVOKE INSERT ON user_account FROM reader_ci"
widened "a column write" "GRANT UPDATE (status) ON $T TO reader_ci" "REVOKE UPDATE (status) ON $T FROM reader_ci"
widened "a write for everyone" "GRANT DELETE ON unlisted TO PUBLIC" "REVOKE DELETE ON unlisted FROM PUBLIC"
widened "a superuser" "ALTER ROLE reader_ci SUPERUSER" "ALTER ROLE reader_ci NOSUPERUSER"
widened "a membership" "CREATE ROLE writers_ci; GRANT writers_ci TO reader_ci" "REVOKE writers_ci FROM reader_ci"
widened "no report" "REVOKE SELECT (status) ON $T FROM reader_ci" "GRANT SELECT (status) ON $T TO reader_ci"
if [[ "$(root -v read_role=nobody_ci <"$ROOT/infra/postgres/identity-read-role-check.sql")" == t ]]; then echo "FAIL check: a missing role passes"; FAIL=1; else echo "PASS check: a missing role"; fi

# The other half: which login the Admin container uses. The very program of postdeploy-verify.sh.
program=$(sed -n "/^ADMIN_LOGIN='/,/'\$/p" "$ROOT/infra/scripts/postdeploy-verify.sh" | sed "1s/^ADMIN_LOGIN='//; \$s/'\$//")
login=$(mktemp)
uses() { # name, expected exit code, URL in the file, further environment
  printf '%s\n' "$3" >"$login"; local rc=0
  env -u IDENTITY_DATABASE_URL -u IDENTITY_DATABASE_READ_URL IDENTITY_DATABASE_READ_URL_FILE="$login" "${@:4}" node -e "$program" >/dev/null 2>&1 || rc=1
  if [[ "$rc" == "$2" ]]; then echo "PASS login: $1"; else echo "FAIL login: $1"; FAIL=1; fi; }
reader=postgresql://hamsu_identity_read:x@postgres:5432/identity; owner=postgresql://hamsu:x@postgres:5432/identity
uses "the read login" 0 "$reader"
uses "the owner in the file" 1 "$owner"
uses "the owner in the preferred variable" 1 "$reader" IDENTITY_DATABASE_READ_URL="$owner"
uses "the writable variable" 1 "$reader" IDENTITY_DATABASE_URL="$owner"
uses "an empty file" 1 ""
rm -f "$login"

# The participation read of the market services: also the very program of postdeploy-verify.sh.
program=$(sed -n "/^PARTY_READ='/,/'\$/p" "$ROOT/infra/scripts/postdeploy-verify.sh" | sed "1s/^PARTY_READ='//; \$s/'\$//")
app=$(mktemp -d); mkdir -p "$app/dist/infra"
echo 'exports.serviceToken=async s=>{if(process.env.NO_TOKEN)throw new Error("refused");return s}' >"$app/dist/infra/service-token.js"
# Answers with the status and code in the first two parts of the path; 401 for another token.
node -e 'const s=require("http").createServer((q,r)=>{const[,status,code,...rest]=q.url.split("/");
const ok=q.headers.authorization==="Bearer hamsu-participation-read"&&/^internal\/identity\/participation-context\/[0-9a-f-]{36}$/.test(rest.join("/"));
r.writeHead(ok?+status:401);r.end(JSON.stringify({code}))}).listen(0,"127.0.0.1",()=>console.log(s.address().port))' >"$app/port" &
server=$!
for _ in $(seq 50); do [[ -s "$app/port" ]] && break; sleep 0.1; done
reads() { # name, expected exit code, status/code, further environment
  local rc=0
  (cd "$app" && env IDENTITY_INTERNAL_URL="http://127.0.0.1:$(<"$app/port")/$3" "${@:4}" node -e "$program") >/dev/null 2>&1 || rc=1
  if [[ "$rc" == "$2" ]]; then echo "PASS participation read: $1"; else echo "FAIL participation read: $1"; FAIL=1; fi; }
reads "an unknown account" 0 404/ACCOUNT_NOT_FOUND
reads "a route that does not exist" 1 404/NOT_FOUND
reads "a refused token" 1 401/ACCOUNT_NOT_FOUND
reads "not configured" 1 503/ACCOUNT_NOT_FOUND
reads "an answer for nobody" 1 200/ACCOUNT_NOT_FOUND
reads "no token" 1 404/ACCOUNT_NOT_FOUND NO_TOKEN=1
# contract-service holds its tokens in one object.
echo 'exports.serviceTokens={value:s=>s,async get(s){if(process.env.NO_TOKEN)throw new Error("refused");return this.value(s)}}' >"$app/dist/infra/service-token.js"
reads "an unknown account, asked by contract-service" 0 404/ACCOUNT_NOT_FOUND
reads "no token of contract-service" 1 404/ACCOUNT_NOT_FOUND NO_TOKEN=1
kill "$server"; rm -rf "$app"
exit "$FAIL"
