#!/usr/bin/env bash
# marketplace-flyway-dev.sh and the synchronization check of postdeploy-verify.sh against a real
# PostgreSQL that starts at the versions of the release before (opportunity 6, competition 6,
# config 1, contract and audit: assumed to be empty databases without Flyway history). CI or an isolated Linux host. Everything is disposable.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
POSTGRES_IMAGE="postgres:16.11-alpine@sha256:4327b9fd295502f326f44153a1045a7170ddbfffed1c3829798328556cfd09e2" # as in ci.yml
BASE=$(sed -n 's/^FROM \(flyway\/flyway:.*\)$/\1/p' "$ROOT/infra/docker/flyway/Dockerfile" | head -1)
P="hamsu-mfl-$$"
WORK=$(mktemp -d)
cleanup() { docker rm -f "$P-postgres" >/dev/null 2>&1 || true; docker network rm "$P" >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT
trap 'echo "setup failed at line $LINENO" >&2' ERR

(umask 077; head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n' >"$WORK/password")
FLYWAY_PASSWORD=$(cat "$WORK/password")
export FLYWAY_PASSWORD
docker network create "$P" >/dev/null
docker run -d --name "$P-postgres" --network "$P" --network-alias postgres -e POSTGRES_USER=hamsu -e POSTGRES_DB=hamsu \
  -v "$WORK/password:/run/password:ro" -e POSTGRES_PASSWORD_FILE=/run/password --user root "$POSTGRES_IMAGE" >/dev/null
for _ in $(seq 1 60); do docker exec "$P-postgres" psql -h 127.0.0.1 -U hamsu -d hamsu -c 'SELECT 1' >/dev/null 2>&1 && break; sleep 1; done

db() { docker exec -i "$P-postgres" psql -U hamsu -v ON_ERROR_STOP=1 -qAt -d "$@"; }
DATABASES="opportunity competition config contract audit"
# 0 for a database that has no Flyway history yet.
versions() {
  local d
  for d in $DATABASES; do
    if [[ "$(db $d -c "SELECT to_regclass('public.flyway_schema_history') IS NOT NULL")" == t ]]; then
      db $d -c "SELECT COALESCE(max(version::int), 0) FROM flyway_schema_history WHERE success"
    else echo 0; fi
  done | xargs
}
# notification had no migration run: it has no history before this release.
notification() { db notification -c "SELECT CASE WHEN to_regclass('public.flyway_schema_history') IS NULL THEN 0 ELSE 1 END"; }
# Puts the databases back to the state of the release before.
reset() { local d; for d in $DATABASES notification; do db hamsu -c "DROP DATABASE IF EXISTS $d" -c "CREATE DATABASE $d TEMPLATE before_$d"; done; }

# The script talks to Compose only for PostgreSQL; any other service answers "yes".
printf '%s\n' '#!/usr/bin/env bash' 'shift 2; service="$1"; shift' \
  "if [[ \"\$service\" == postgres ]]; then exec docker exec -i $P-postgres \"\$@\"; fi" >"$WORK/compose"
export HAMSU_ROOT="$ROOT" COMPOSE="bash $WORK/compose" HAMSU_BACKEND_NETWORK="$P" PASSWORD_FILE="$WORK/password" ATTEMPTS=1 ADMIN_URL=
migrate() { bash "$ROOT/infra/scripts/marketplace-flyway-dev.sh" "$@" >"$WORK/out" 2>&1 && echo pass || echo stop; }

PASS=0 FAIL=0
check() {
  if [[ "$2" == "$3" ]]; then PASS=$((PASS + 1)); echo "PASS $1"
  else FAIL=$((FAIL + 1)); echo "FAIL $1: expected [$2], got [$3]"; tail -5 "$WORK/out" || true; fi
}
says() { grep -qF "$1" "$WORK/out" && echo yes || echo no; }

for entry in opportunity:6 competition:6 config:1; do
  d=${entry%:*}
  db hamsu -c "CREATE DATABASE before_$d"
  docker run --rm --network "$P" -e FLYWAY_PASSWORD -v "$ROOT/services/$d-service/flyway/sql:/flyway/sql:ro" "$BASE" \
    -url="jdbc:postgresql://postgres:5432/before_$d" -user=hamsu -locations=filesystem:/flyway/sql -target="${entry#*:}" migrate >/dev/null
done
# Assumed start state, to be confirmed by the read-only check on the host: the contract and audit databases exist and
# are empty, without Flyway history. Not covered here: one of them already at V1, and a missing one.
db hamsu -c "CREATE DATABASE before_contract"
db hamsu -c "CREATE DATABASE before_audit"
db hamsu -c "CREATE DATABASE before_notification"
db hamsu -c "CREATE DATABASE identity"
db identity -c "CREATE TABLE operator_token_use (jti TEXT)"

setting="INSERT INTO config_local_read_model VALUES ('hand.placed', gen_random_uuid(), '1', now())"
opportunity="SET session_replication_role = replica; INSERT INTO opportunity (opportunity_id, organizer_party_id, created_by_account_id, state, transaction_currency, qcap, published_at, created_at, updated_at)
  VALUES (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'Published', 'IRR', 1, now(), now(), now())"
competition="SET session_replication_role = replica; INSERT INTO competition_opportunity (opportunity_id, organizer_party_id, competition_mode, divisible, transaction_currency, base_price, price_step, qcap, qmin,
  quantity_step, price_weight, quantity_weight, full_completion_required, automatic_extension_enabled, is_remainder, start_time, end_time, rule_version, phase, source_event_id, created_at, updated_at)
  VALUES (gen_random_uuid(), gen_random_uuid(), 'auction', TRUE, 'IRR', 1000, 50, 100, 10, 5, 70, 30, FALSE, FALSE, FALSE, now(), now() + interval '3 days', 'rules-1', 'open', gen_random_uuid(), now(), now())"
for entry in "opportunity|a setting placed by hand|$setting" "opportunity|a published opportunity|$opportunity" \
  "competition|a setting placed by hand|$setting" "competition|a competition|$competition"; do
  IFS='|' read -r -d '' d what sql <<<"$entry" || true
  reset
  db "$d" -c "$sql"
  check "$d: $what stops the release" "stop yes" "$(migrate) $(says "$d: rows from before V8 need an owner decision")"
  check "$d: $what: nothing was migrated" "6 6 1 0 0" "$(versions)"
done

# competition V10 numbers no existing invoice (D-180): one invoice stops the release before any database is migrated.
reset
db competition -c "SET session_replication_role = replica; INSERT INTO invoice (invoice_id, allocation_id, liable_party_id, liable_side, opportunity_id, fee_basis_amount, fee_amount_irr, fee_rate_percent, tariff_model, tariff_config_version_id, status, issued_at, updated_at)
  VALUES (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'organizer', gen_random_uuid(), 1000, 10, 1, 'fixed', gen_random_uuid(), 'issued', now(), now())"
check "competition: an existing invoice stops the release" "stop yes" "$(migrate) $(says "V10 numbers no existing invoice")"
check "competition: an existing invoice: nothing was migrated" "6 6 1 0 0" "$(versions)"
reset
db hamsu -c "DROP DATABASE contract" -c "CREATE DATABASE contract"
db contract -c "CREATE TABLE unknown_origin (id INT)"
check "contract: objects without history stop the release" "stop yes" "$(migrate) $(says 'contract: 1 objects without Flyway history')"
check "contract: objects without history: nothing was migrated" "6 6 1 0 0" "$(versions)"

reset
db config -c "UPDATE flyway_schema_history SET checksum = 1 WHERE version = '1'"
check "a changed history stops the release" "stop 6 6 1 0 0" "$(migrate) $(versions)"
reset
db hamsu -c "DROP DATABASE config" -c "CREATE DATABASE config"
db config -c "CREATE TABLE unknown_origin (id INT)"
check "objects without history stop the release" "stop yes" "$(migrate) $(says 'objects without Flyway history')"

reset
check "the check passes at the versions of the release before" "pass yes" "$(migrate --check) $(says 'precheck=ok databases=6')"
check "the check migrates nothing" "6 6 1 0 0 0" "$(versions) $(notification)"
latest=$(for d in $DATABASES; do ls "$ROOT/services/$d-service/flyway/sql" | sed -n 's/^V\([0-9]*\)__.*/\1/p' | sort -n | tail -1; done | xargs)
check "the migration reaches the latest versions" "pass $latest" "$(migrate) $(versions)"
check "notification is migrated from an empty database" \
  "$(ls "$ROOT/services/notification-service/flyway/sql" | sed -n 's/^V\([0-9]*\)__.*/\1/p' | sort -n | tail -1)" \
  "$(db notification -c "SELECT max(version::int) FROM flyway_schema_history WHERE success")"
# Trading parties (D-172): a record from before them stops the release, a draft too; later ones do not.
draft="${opportunity/\'Published\'/\'Draft\'}"
db opportunity -c "${draft/, 1, now(),/, 1, NULL,}"
check "a draft from before trading parties stops the release" "stop yes" "$(migrate --check) $(says '1 rows of opportunity name parties')"
db identity -c "CREATE TABLE schema_bootstrap (filename TEXT)" -c "INSERT INTO schema_bootstrap VALUES ('V11__earlier.sql')"
check "an identity database without trading parties is told apart" "stop yes" "$(migrate --check) $(says '1 rows of opportunity name parties')"
db identity -c "INSERT INTO schema_bootstrap VALUES ('V12__trading_party.sql')"
check "with trading parties the same draft does not stop it" pass "$(migrate --check)"
db opportunity -c "$setting"
check "after V8 the same rows do not stop a release" "pass $latest" "$(migrate) $(versions)"

# The versions a server of the release before runs: 8/8/3, empty contract and audit databases, and a
# competition that has an allocation and no invoice. Nothing may stop, and the records stay.
for entry in opportunity:8 competition:8 config:3; do
  d=${entry%:*}
  db hamsu -c "DROP DATABASE IF EXISTS $d" -c "CREATE DATABASE $d"
  docker run --rm --network "$P" -e FLYWAY_PASSWORD -v "$ROOT/services/$d-service/flyway/sql:/flyway/sql:ro" "$BASE" \
    -url="jdbc:postgresql://postgres:5432/$d" -user=hamsu -locations=filesystem:/flyway/sql -target="${entry#*:}" migrate >/dev/null
done
for d in contract audit; do db hamsu -c "DROP DATABASE IF EXISTS $d" -c "CREATE DATABASE $d"; done
bound="${competition/rule_version, phase,/rule_version, fee_conditions, fee_config_version_id, phase,}"
bound="${bound/\'rules-1\', \'open\',/\'rules-1\', \'{\}\'::jsonb, gen_random_uuid(), \'open\',}"
db competition -c "$bound" -c "SET session_replication_role = replica; INSERT INTO allocation (allocation_id, opportunity_id, offer_id, participant_party_id, accepted_quantity, unit_price, status, created_at, updated_at)
  SELECT gen_random_uuid(), opportunity_id, gen_random_uuid(), gen_random_uuid(), 10, 1000, 'provisional', now(), now() FROM competition_opportunity"
kept() { db competition -c "SELECT (SELECT count(*) FROM competition_opportunity) || ' ' || (SELECT count(*) FROM allocation) || ' ' || (SELECT count(*) FROM invoice)"; }
check "from the deployed versions: the check passes" "pass yes" "$(migrate --check) $(says 'precheck=ok databases=6')"
check "from the deployed versions: the check migrates nothing" "8 8 3 0 0" "$(versions)"
check "from the deployed versions: the migration reaches the latest versions" "pass $latest" "$(migrate) $(versions)"
check "from the deployed versions: the competition and its allocation are kept, no invoice appears" "1 1 0" "$(kept)"

# A password that changed in a release that was cut: .env is ahead of the file.
echo not-the-password >"$WORK/older"; echo "POSTGRES_PASSWORD=$FLYWAY_PASSWORD" >"$WORK/env"
check "with an older password file alone the release stops" stop "$(PASSWORD_FILE="$WORK/older" ENV_FILE="$WORK/none" migrate --check)"
check "with the password of .env it goes on" pass "$(PASSWORD_FILE="$WORK/older" ENV_FILE="$WORK/env" migrate --check)"

# From V8 on, a published record without fee conditions stops the release before any change.
for entry in "opportunity|opportunity|$opportunity" "competition|competition_opportunity|$competition"; do
  IFS='|' read -r -d '' d table sql <<<"$entry" || true
  db "$d" -c "$sql"
  check "$d: a record without fee conditions stops the check" "stop yes" "$(migrate --check) $(says "$d: 1 records without bound fee conditions; nothing was changed")"
  db "$d" -c "SET session_replication_role = replica; DELETE FROM $table"
  check "$d: without such a record the check passes" "pass yes" "$(migrate --check) $(says 'precheck=ok databases=6')"
done

# The final check of a deployment reads the synchronization state.
synced() { { bash "$ROOT/infra/scripts/postdeploy-verify.sh" || true; } >"$WORK/out" 2>&1; says "postdeploy: OK opportunity configuration synchronization"; }
state() { db opportunity -c "UPDATE config_sync_state SET last_error = $1, last_attempt_at = $2, last_synced_at = $3"; }
check "never synchronized is refused" no "$(synced)"
state NULL "now()" "now()"
check "synchronized is accepted" yes "$(synced)"
state "'nothing_published'" "now()" NULL
check "reached, but nothing published yet, is accepted" yes "$(synced)"
state "'CONFIG_SERVICE_REFUSED'" "now()" NULL
check "a refused identity is not accepted" no "$(synced)"
state NULL "now() - interval '10 minutes'" "now()"
check "an old attempt is not accepted" no "$(synced)"

# The image is built once per Dockerfile; here every build fails.
mkdir -p "$WORK/bin" "$WORK/other"
printf '%s\n' '#!/usr/bin/env bash' 'if [[ "$1" == build ]]; then exit 1; fi' "exec $(command -v docker) \"\$@\"" >"$WORK/bin/docker"
chmod +x "$WORK/bin/docker"
PATH="$WORK/bin:$PATH" migrate --check >/dev/null
check "an unchanged Flyway image is not built again" no "$(says "cannot build")"
{ cat "$ROOT/infra/docker/flyway/Dockerfile"; echo "# another recipe"; } >"$WORK/other/Dockerfile"
PATH="$WORK/bin:$PATH" FLYWAY_CONTEXT="$WORK/other" migrate --check >/dev/null
check "another Dockerfile is built" yes "$(says "cannot build")"

echo "results pass=$PASS fail=$FAIL"
[[ "$FAIL" -eq 0 ]]
