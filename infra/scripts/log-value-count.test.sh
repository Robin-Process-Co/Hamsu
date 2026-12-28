#!/usr/bin/env bash
# log-value-count.sh against a real PostgreSQL with the migrated identity schema and real container logs.
# CI or an isolated Linux host. Synthetic values; everything is disposable.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
P="hamsu-lvc-$$"
IMAGE=postgres:16.16-alpine@sha256:a21b89cba8b1d2fde2c32d6bf5b50d540ab370ac05e93dfc63ad36a8893341ae
WORK=$(mktemp -d)
mkdir "$WORK/logs"
trap 'docker rm -f "$P" "$P-clean" "$P-other" >/dev/null 2>&1 || true; rm -rf "$WORK"' EXIT
docker run -d --name "$P" -e POSTGRES_USER=hamsu -e POSTGRES_PASSWORD=ci "$IMAGE" >/dev/null
for _ in $(seq 1 60); do docker exec "$P" psql -h 127.0.0.1 -U hamsu -c 'SELECT 1' >/dev/null 2>&1 && break; sleep 1; done
db() { docker exec -i "$P" psql -U hamsu -v ON_ERROR_STOP=1 -qAt "$@" >/dev/null; }
db -c 'CREATE DATABASE identity'
while read -r file; do db -d identity -1 -f - <"$file"; done < <(find "$ROOT/services/identity-service/flyway/sql" -name 'V*.sql' | sort -V)

NATIONAL=0499370899 MOBILE=9120000417 EMAIL=lvc.person@example.test CODE=482913 LINK=$(printf 'A%.0s' $(seq 1 43)) RECOVERY=$(printf 'B%.0s' $(seq 1 43)) MARKER=lvc-marker-1
export MAIN_PG="docker exec -i $P psql -U hamsu" LOG_DIRS="$WORK/logs"
FAIL=0
pass() { echo "PASS $1"; }
bad() { echo "FAIL $1: $2"; FAIL=1; }
# The log of a container that has stopped.
logs() { docker rm -f "$P-$1" >/dev/null 2>&1 || true; printf '%s\n' "$2" | docker run -i --name "$P-$1" --entrypoint cat "$IMAGE" >/dev/null; }
# The traffic starts now, in the second after the last container was created, unless a start is given.
run() { sleep 1; CONTAINERS="$(docker ps -aq --no-trunc --filter "name=^/$P-")" bash "$ROOT/infra/scripts/log-value-count.sh" "$MARKER" "${1:-$(date -u +%Y-%m-%dT%H:%M:%SZ)}" 2>&1; }
expect() {
  local out
  out=$(run "${3:-}") || true
  if [[ "$out" == *"$2"* ]]; then pass "$1"; else bad "$1" "$out"; fi
  for value in "$NATIONAL" "$MOBILE" "$EMAIL" "$CODE" "$LINK" "$RECOVERY"; do [[ "$out" != *"$value"* ]] || bad "$1" "a value was printed"; done
}

HARMLESS="{\"event\":\"listening\",\"port\":3001,\"marker\":\"$MARKER\",\"at\":\"2026-01-01T00:00:00.482913Z\"}"
logs clean "$HARMLESS"
logs other '{"event":"started"}'
expect "no stored value: zero proves nothing" "no stored value of the kind national"

A=00000000-0000-4000-8000-000000000001
db -d identity <<SQL
SET session_replication_role = replica;
INSERT INTO user_account (user_account_id, account_category, email, registration_lifecycle, status, created_at, updated_at)
  VALUES ('$A', 'iranian_individual', 'LVC.person@example.test', 'active_restricted', 'active', now(), now());
INSERT INTO iranian_national_identity (user_account_id, national_id_number, created_at) VALUES ('$A', '$NATIONAL', now());
INSERT INTO mobile_contact (mobile_contact_id, user_account_id, e164_number, country_code, recorded_at)
  VALUES (gen_random_uuid(), '$A', '+98$MOBILE', 'IR', now());
INSERT INTO auth_challenge (challenge_id, purpose, user_account_id, code_hash, expires_at, created_at, status, attempt_count, send_count)
  VALUES (gen_random_uuid(), 'sms_access', '$A', encode(sha256('$CODE'), 'hex'), now(), now(), 'open', 0, 1),
         (gen_random_uuid(), 'password_reset', '$A', encode(sha256('$RECOVERY'), 'hex'), now(), now(), 'open', 0, 1);
INSERT INTO registration_request (registration_request_id, account_category, payload, email, created_at, updated_at)
  VALUES (gen_random_uuid(), 'iranian_individual', '{"nationalId":"7731689962","mobile":"+989120000533"}', 'unfinished@example.test', now(), now());
INSERT INTO registration_password_continuation (continuation_id, registration_request_id, token_hash, expires_at, created_at)
  VALUES (gen_random_uuid(), gen_random_uuid(), encode(sha256('$LINK'), 'hex'), now(), now());
SQL
state() { docker exec "$P" pg_dump -U hamsu identity | grep -v '^.\(un\)\?restrict' | sha256sum; }
before=$(state)

expect "clean logs, and digits of a time are not a code" "log-value-count: PASS"
out=$(run) && pass "clean logs end with success" || bad "clean logs end with success" "$out"

while IFS='|' read -r name count line; do
  logs other "$line"
  expect "$name is found" "$P-other [json-file]:$count"
  expect "$name fails the run" "FAIL - a value is in a log"
done <<LINES
a national ID| national=1 mobile=0 email=0 session=0 code=0 link=0 token=0|{"id":"$NATIONAL"}
a national ID in Persian digits| national=1 mobile=0 email=0 session=0 code=0 link=0 token=0|۰۴۹۹۳۷۰۸۹۹
a mobile number in domestic form| national=0 mobile=1 email=0 session=0 code=0 link=0 token=0|to 0$MOBILE
a mobile number in international form| national=0 mobile=1 email=0 session=0 code=0 link=0 token=0|to +98$MOBILE
a mobile number with spaces| national=0 mobile=1 email=0 session=0 code=0 link=0 token=0|to 0912 000 0417
a national ID of an unfinished registration| national=1 mobile=0 email=0 session=0 code=0 link=0 token=0|id 7731689962
a mobile number of an unfinished registration| national=0 mobile=1 email=0 session=0 code=0 link=0 token=0|to 09120000533
an e-mail address in other letters| national=0 mobile=0 email=1 session=0 code=0 link=0 token=0|to Lvc.Person@Example.test
an encoded e-mail address| national=0 mobile=0 email=1 session=0 code=0 link=0 token=0|GET /x?e=lvc.person%40example.test
a code| national=0 mobile=0 email=0 session=0 code=1 link=0 token=0|{"code":"$CODE"}
a code after an escaped line end| national=0 mobile=0 email=0 session=0 code=1 link=0 token=0|{"m":"text\n$CODE"}
a code after an encoded space| national=0 mobile=0 email=0 session=0 code=1 link=0 token=0|GET /x?m=text%20$CODE
a link token| national=0 mobile=0 email=0 session=0 code=0 link=1 token=0|GET /x?token=$LINK
an encoded link token| national=0 mobile=0 email=0 session=0 code=0 link=1 token=0|GET /x?u=token%3D$LINK
a recovery token| national=0 mobile=0 email=0 session=0 code=0 link=1 token=0|GET /reset?token=$RECOVERY
a signed token| national=0 mobile=0 email=0 session=0 code=0 link=0 token=1|Bearer eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJzeW50aGV0aWMifQ.x
LINES

logs other '{"event":"started"}'
echo "refused $NATIONAL" >"$WORK/logs/edge.log"
expect "a log file outside Docker is searched" "file edge.log: national=1"
gzip "$WORK/logs/edge.log"
expect "a rotated log file is searched" "file edge.log.gz: national=1"
echo broken >"$WORK/logs/edge.log.gz"
expect "a log that cannot be read is not a zero" "file edge.log.gz cannot be searched"
rm "$WORK/logs/edge.log.gz"
head -c 3000000 /dev/zero | tr '\0' a >"$WORK/logs/long.log"; echo " $CODE" >>"$WORK/logs/long.log"
expect "a value in a very long line is found" "file long.log: national=0 mobile=0 email=0 session=0 code=1"
rm "$WORK/logs/long.log"

printf 'national|7731689970\n' >"$WORK/refused"
logs other 'detail 7731689970'
export EXTRA_VALUES_FILE="$WORK/refused"
chmod 644 "$WORK/refused"; expect "refused values that others can read" "can be read by others"
chmod 600 "$WORK/refused"; expect "a refused value is found" "$P-other [json-file]: national=1"
unset EXTRA_VALUES_FILE
expect "without the file it is not known" "log-value-count: PASS"

expect "a container younger than the traffic" "is younger than the traffic" 2020-01-01T00:00:00Z
expect "a start in the future" "is in the future" 2099-01-01T00:00:00Z
logs clean '{"event":"listening"}'
expect "the marker is not found" "the marker was not found"
MAIN_PG=false expect "a database that cannot be read" "the stored values cannot be read"
[[ "$(state)" == "$before" ]] && pass "the database is unchanged" || bad "the database is unchanged" changed
[[ -z "$(find /dev/shm /tmp -maxdepth 1 -name 'lvc.*' 2>/dev/null)" ]] && pass "no value is left on the host" || bad "no value is left on the host" "a directory remains"
exit "$FAIL"
