#!/usr/bin/env bash
# release-readiness.sh and check-financial-switches.py against a real PostgreSQL and RabbitMQ. The
# Compose command is a stand-in: it renders a file and runs node with the environment of a "container".
# CI or an isolated Linux host.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
P="hamsu-ready-pg-$$"; Q="hamsu-ready-mq-$$"
export DIR; DIR=$(mktemp -d)
trap 'docker rm -f "$P" "$Q" >/dev/null 2>&1 || true; rm -rf "$DIR"' EXIT
docker run -d --name "$P" -e POSTGRES_USER=root_ci -e POSTGRES_PASSWORD=server-secret-ci \
  postgres:16.16-alpine@sha256:a21b89cba8b1d2fde2c32d6bf5b50d540ab370ac05e93dfc63ad36a8893341ae >/dev/null
docker run -d --name "$Q" "$(sed -nE 's/^    image: (rabbitmq:.*)$/\1/p' "$ROOT/docker-compose.dev.yml")" >/dev/null
# The broker is watched from outside: a rabbitmqctl that runs before the server has written its Erlang
# cookie creates one as root, and the server then ends.
started() { for _ in $(seq 1 90); do if "${@:2}" >/dev/null 2>&1; then return; fi; sleep 1; done; echo "FAIL $1 did not start"; docker logs --tail 30 "$1"; exit 1; }
broker_up() { docker logs "$Q" 2>&1 | grep 'Server startup complete'; }
started "$P" docker exec "$P" psql -h 127.0.0.1 -U root_ci -d postgres -c 'SELECT 1'
started "$Q" broker_up
db() { docker exec -i "$P" psql -U root_ci -v ON_ERROR_STOP=1 -qAt "$@"; }
db -d postgres -c "CREATE ROLE limited_ci LOGIN"
for d in opportunity competition contract; do db -d postgres -c "CREATE DATABASE $d"; done
HISTORY="CREATE TABLE flyway_schema_history (version TEXT, success BOOLEAN); INSERT INTO flyway_schema_history VALUES ('1', true), ('8', true)"
db -d opportunity -c "$HISTORY; CREATE TABLE opportunity (published_at TIMESTAMPTZ); INSERT INTO opportunity VALUES (now()), (NULL); CREATE TABLE config_local_read_model (id INT)"
db -d competition -c "$HISTORY; CREATE TABLE competition_opportunity (id INT); INSERT INTO competition_opportunity VALUES (1), (2); CREATE TABLE invoice (id INT); INSERT INTO invoice VALUES (1); CREATE TABLE outbox_message (published_at TIMESTAMPTZ, body TEXT); INSERT INTO outbox_message VALUES (NULL, 'row-content-ci')"
mq() { docker exec "$Q" rabbitmqadmin -q "$@" >/dev/null; }
mq declare exchange name=hamsu.domain type=topic durable=true
mq declare queue name=contract.events durable=true
mq declare queue name=competition.payment-held durable=true
mq declare binding source=hamsu.domain destination=contract.events routing_key='contract.#'
mq declare binding source=hamsu.domain destination=competition.payment-held routing_key='payment.confirmed'
mq publish exchange=hamsu.domain routing_key=contract.test payload=message-content-ci
for _ in $(seq 1 20); do docker exec "$Q" rabbitmqctl -q list_queues name messages | grep -q 'contract.events.1$' && break; sleep 1; done

SERVICES=(identity-service opportunity-service competition-service contract-service notification-service audit-service config-service admin-panel)
cat >"$DIR/compose" <<'STUB'
#!/usr/bin/env bash
if [[ "$1" == config ]]; then exec cat "$DIR/config.json"; fi
[[ "$1 $2" == "exec -T" && -f "$DIR/env-$3" ]] || exit 1
mapfile -t vars <"$DIR/env-$3"; shift 3
exec env "${vars[@]}" "$@"
STUB
chmod +x "$DIR/compose"
mkdir -p "$DIR/root/services/competition-service/src" "$DIR/root/services/contract-service/src" "$DIR/empty"
echo 'const { FINANCIAL_ONE_ENABLED: on } = process.env;' >"$DIR/root/services/competition-service/src/a.ts"
echo 'export const x = 1;' >"$DIR/root/services/contract-service/src/a.ts"
config() { # competition environment, contract environment (JSON)
  printf '{"services":{"competition-service":{"environment":%s},"contract-service":{"environment":%s},"redis":{}}}' "$1" "$2" >"$DIR/config.json"; }
good() { config '{"FINANCIAL_ONE_ENABLED":"false","EVENT_DEDUP_TTL_SECONDS":"","DB":"value-secret-ci"}' '{}'; for s in "${SERVICES[@]}"; do echo "FINANCIAL_ONE_ENABLED=false" >"$DIR/env-$s"; done; }
export HAMSU_ROOT="$DIR/root" COMPOSE="$DIR/compose" MAIN_PG="docker exec -i $P psql -U root_ci" RABBIT="docker exec $Q rabbitmqctl"
SCRIPT="$ROOT/infra/scripts/release-readiness.sh"
FAIL=0
has() { if grep -qxF "readiness: $1" "$DIR/log"; then echo "PASS $1"; else echo "FAIL missing: $1"; FAIL=1; fi; }
refused() { local out; if out=$(bash "$SCRIPT" ${SCRIPT_ARG:-} 2>&1); then echo "FAIL $1: accepted"; FAIL=1; elif grep -qF "$2" <<<"$out"; then echo "PASS $1"; else echo "FAIL $1: $out"; FAIL=1; fi
  if grep -q 'secret-ci' <<<"$out"; then echo "FAIL $1: a value was printed"; FAIL=1; fi; }
state() { docker exec "$P" pg_dumpall -U root_ci | grep -v '^.\(un\)\?restrict' | sha256sum; docker exec "$Q" rabbitmqctl -q list_queues name messages messages_ready messages_unacknowledged | sort; }

good; before=$(state)
bash "$SCRIPT" 2>&1 | tee "$DIR/log"
has "financial_switches configuration=off running_not_off=0"
has "database=opportunity state=migrated version=8 tables=3"
has "database=config state=missing"
has "database=contract state=empty version=none tables=0"
has "rows published_opportunities=1 opportunity_settings=0 opportunity_unsent_events=no_table"
has "rows competitions=2 invoices=1 competition_settings=no_table competition_unsent_events=1"
has "queue=contract.events messages=1"
has "payment_queues=1 payment_bindings=1"
has "PASS read_only=yes"
if grep -qE 'secret-ci|content-ci|root_ci' "$DIR/log"; then echo "FAIL the log holds a value, a row or a message"; FAIL=1; else echo "PASS the log holds names and counts only"; fi
if [[ "$(state)" == "$before" ]]; then echo "PASS nothing was changed"; else echo "FAIL something changed"; FAIL=1; fi
# The server check does not read sources, so files that an earlier release left there do not matter.
if [[ "$(bash "$SCRIPT" --switches | wc -l)" == 2 ]]; then echo "PASS --switches reads no fact"; else echo "FAIL --switches"; FAIL=1; fi

config '{"FINANCIAL_ONE_ENABLED":"true"}' '{}'; refused "a switch set to true" "competition-service: FINANCIAL_ONE_ENABLED is not off"
config '{"FINANCIAL_ONE_ENABLED":"False-secret-ci"}' '{}'; refused "an ambiguous switch" "competition-service: FINANCIAL_ONE_ENABLED is not off"
config '{"FINANCIAL_ONE_ENABLED":"false"}' '{"FINANCIAL_OTHER":"secret-ci"}'; refused "another financial setting" "contract-service: FINANCIAL_OTHER is not off"
config '{"FINANCIAL_ONE_ENABLED":"false","EVENT_DEDUP_TTL_SECONDS":"600"}' '{}'; refused "an unapproved event retention" "EVENT_DEDUP_TTL_SECONDS has a value"
echo '{}' >"$DIR/config.json"; refused "an empty configuration" "no service in the configuration"
# In a running container: reported before the release, refused after it.
running() { # name, expected line
  local out; out=$(bash "$SCRIPT" 2>&1) || { echo "FAIL $1 stops the release before it: $out"; FAIL=1; }
  if grep -qxF "readiness: running service=$2" <<<"$out"; then echo "PASS $1 is reported"; else echo "FAIL $1 is not reported"; FAIL=1; fi
  SCRIPT_ARG=--switches refused "$1 after the release" "service=$2"; }
good; echo "FINANCIAL_ONE_ENABLED=secret-ci" >"$DIR/env-contract-service"; running "a switch" "contract-service financial=on=FINANCIAL_ONE_ENABLED"
good; echo "EVENT_DEDUP_TTL_SECONDS=600" >"$DIR/env-opportunity-service"; running "an event retention" "opportunity-service financial=on=EVENT_DEDUP_TTL_SECONDS"
good; rm "$DIR/env-admin-panel"; running "a stopped container" "admin-panel financial=unreadable"
# The source check, as CI runs it.
source_check() { # name, expected exit code, expected text, root
  local out rc=0; out=$(python3 "$ROOT/infra/security/check-financial-switches.py" --source "$4" <"$DIR/config.json" 2>&1) || rc=$?
  if [[ "$rc" == "$2" ]] && grep -qF "$3" <<<"$out"; then echo "PASS $1"; else echo "FAIL $1: rc=$rc $out"; FAIL=1; fi; }
good; source_check "a declared switch" 0 "financial_switches: OK" "$DIR/root"
config '{}' '{}'; source_check "a switch that the code reads and nobody declared" 1 'competition-service: FINANCIAL_ONE_ENABLED is not declared as "false"' "$DIR/root"
source_check "a missing source tree" 1 "no service source found" "$DIR/empty"
good; mkdir -p "$DIR/root/packages/shared/src"; echo '"FINANCIAL_TWO_ENABLED"' >"$DIR/root/packages/shared/src/a.ts"
source_check "a switch in a shared package" 1 "package shared: FINANCIAL_TWO_ENABLED belongs in a service" "$DIR/root"
good; MAIN_PG="docker exec -i $P psql -U nobody_ci" refused "an unreadable database" "database postgres cannot be read"
MAIN_PG="docker exec -i $P psql -U limited_ci" refused "an unreadable table" "database opportunity cannot be read"
RABBIT="docker exec $Q rabbitmqctl -n nobody@ci" refused "an unreadable broker" "the broker cannot be read"
exit "$FAIL"
