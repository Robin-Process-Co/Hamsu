#!/usr/bin/env bash
# release-readiness.sh, its use in deploy-vps.yml and check-financial-switches.py against a real
# PostgreSQL, a real RabbitMQ and a real Compose project whose services are idle node processes of the
# image that the services use. Only the rendering of the configuration is a stand-in.
# CI or an isolated Linux host.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
P="hamsu-ready-pg-$$"; Q="hamsu-ready-mq-$$"
export DIR; DIR=$(mktemp -d)
export PROJECT="hamsu-ready-$$"
trap 'docker rm -f "$P" "$Q" >/dev/null 2>&1 || true; docker ps -aq --filter "label=com.docker.compose.project=$PROJECT" | xargs -r docker rm -f >/dev/null 2>&1 || true; docker network rm "${PROJECT}_default" >/dev/null 2>&1 || true; rm -rf "$DIR"' EXIT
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
db -d opportunity -c "$HISTORY; CREATE TABLE opportunity (published_at TIMESTAMPTZ, state TEXT, end_time TIMESTAMPTZ); INSERT INTO opportunity VALUES (now(), 'Published', now() - interval '1 hour'), (now(), 'Ended', now() - interval '1 hour'), (NULL, 'Draft', NULL); CREATE TABLE config_local_read_model (id INT)"
db -d competition -c "$HISTORY; CREATE TABLE competition_opportunity (id INT, phase TEXT); INSERT INTO competition_opportunity VALUES (1, 'closed'), (2, 'cancelled'); CREATE TABLE allocation (id INT, status TEXT); INSERT INTO allocation VALUES (1, 'finalized'); CREATE TABLE invoice (id INT); INSERT INTO invoice VALUES (1); CREATE TABLE outbox_message (published_at TIMESTAMPTZ, body TEXT, event_type TEXT, attempt_count INT); INSERT INTO outbox_message VALUES (NULL, 'row-content-ci', 'config.sync_test', 2)"
mq() { docker exec "$Q" rabbitmqadmin -q "$@" >/dev/null; }
mq declare exchange name=hamsu.domain type=topic durable=true
mq declare queue name=contract.events durable=true
mq declare queue name=competition.payment-held durable=true
mq declare binding source=hamsu.domain destination=contract.events routing_key='contract.#'
mq declare binding source=hamsu.domain destination=competition.payment-held routing_key='payment.confirmed'
mq publish exchange=hamsu.domain routing_key=contract.test payload=message-content-ci
for _ in $(seq 1 20); do docker exec "$Q" rabbitmqctl -q list_queues name messages | grep -q 'contract.events.1$' && break; sleep 1; done

SERVICES=(identity-service opportunity-service competition-service contract-service notification-service audit-service config-service admin-panel)
printf '#!/usr/bin/env bash\nexec cat "$DIR/config.json"\n' >"$DIR/compose"
chmod +x "$DIR/compose"
NODE="$(sed -nE '1s/^FROM ([^ ]+).*/\1/p' "$ROOT/services/competition-service/Dockerfile")"
A=$(printf 'a%.0s' {1..40}); B=$(printf 'b%.0s' {1..40})
IDLE='process.on("SIGTERM",()=>process.exit());setInterval(()=>{},1e6)'
# Arguments: service, revision, value of the switch in the container configuration, start command prefix.
define() {
  printf '{"services":{"%s":{"image":"%s","restart":"unless-stopped","labels":{"org.opencontainers.image.revision":"%s"},"environment":{"FINANCIAL_ONE_ENABLED":"%s"},"command":["sh","-c",%s]}}}' \
    "$1" "$NODE" "$2" "$3" "$(python3 -c 'import json, sys; print(json.dumps(sys.argv[1].replace("$", "$$")))' "${4:-}exec node -e '$IDLE'")" >"$DIR/$1.json"; }
real() { local files=() s; for s in "${SERVICES[@]}"; do files+=(-f "$DIR/$s.json"); done; docker compose -p "$PROJECT" "${files[@]}" "$@"; }
up() { real up -d "$@" >/dev/null 2>&1 || { echo "FAIL setup: up $*"; exit 1; }; }
release() { local s; for s in "${SERVICES[@]}"; do define "$s" "$1" false; done; up; rm -f "$MARK"; } # what a finished release leaves
running() { docker ps -q --filter "label=com.docker.compose.project=$PROJECT" --filter "label=com.docker.compose.service=$1" | wc -l; }
mkdir -p "$DIR/root/services/competition-service/src" "$DIR/root/services/contract-service/src" "$DIR/empty"
echo 'const { FINANCIAL_ONE_ENABLED: on } = process.env;' >"$DIR/root/services/competition-service/src/a.ts"
echo 'export const x = 1;' >"$DIR/root/services/contract-service/src/a.ts"
config() { # competition environment, contract environment (JSON)
  printf '{"services":{"competition-service":{"environment":%s},"contract-service":{"environment":%s},"redis":{}}}' "$1" "$2" >"$DIR/config.json"; }
good() { config '{"FINANCIAL_ONE_ENABLED":"false","EVENT_DEDUP_TTL_SECONDS":"","DB":"value-secret-ci"}' '{}'; }
MARK="$DIR/root/var/release-unfinished"
export HAMSU_ROOT="$DIR/root" COMPOSE="$DIR/compose" MAIN_PG="docker exec -i $P psql -U root_ci" RABBIT="docker exec $Q rabbitmqctl"
SCRIPT="$ROOT/infra/scripts/release-readiness.sh"
FAIL=0; ARGS=()
has() { if grep -qxF "readiness: $1" "$DIR/log"; then echo "PASS $1"; else echo "FAIL missing: $1"; FAIL=1; fi; }
refused() { local out; if out=$(bash "$SCRIPT" "${ARGS[@]}" 2>&1); then echo "FAIL $1: accepted"; FAIL=1; elif grep -qF "$2" <<<"$out"; then echo "PASS $1"; else echo "FAIL $1: $out"; FAIL=1; fi
  if grep -q 'secret-ci' <<<"$out"; then echo "FAIL $1: a value was printed"; FAIL=1; fi; }
state() { docker exec "$P" pg_dumpall -U root_ci | grep -v '^.\(un\)\?restrict' | sha256sum; docker exec "$Q" rabbitmqctl -q list_queues name messages messages_ready messages_unacknowledged | sort; }

good; release "$A"; before=$(state)
bash "$SCRIPT" 2>&1 | tee "$DIR/log"
has "running switched_on=0 unreadable=0 not_running=0 revisions=${A:0:12}"
has "release_state=consistent"
has "database=opportunity state=migrated version=8 tables=3"
has "database=config state=missing"
has "database=contract state=empty version=none tables=0"
has "rows opportunities=3 published_opportunities=2 opportunity_settings=0 opportunity_unsent_events=no_table"
has "rows never_activated_past_end=1"
has "WARNING - 1 published opportunities were never activated and their end has passed; nothing was changed"
has "rows competitions=2 invoices=1 competition_settings=no_table competition_unsent_events=1"
has "rows open_competitions=0 open_reservations=0"
has "unsent database=competition event=config.sync_test count=1 attempts=2"
has "broker_users=1"
has "queue=contract.events messages=1"
has "payment_queues=1 payment_bindings=1"
has "PASS"
if grep -qE 'secret-ci|content-ci|root_ci' "$DIR/log"; then echo "FAIL the log holds a value, a row or a message"; FAIL=1; else echo "PASS the log holds names and counts only"; fi
if [[ "$(state)" == "$before" ]]; then echo "PASS no record and no message was changed"; else echo "FAIL something changed"; FAIL=1; fi
if [[ "$(real ps -q --status running | wc -l)" == 8 ]]; then echo "PASS a consistent release is left alone"; else echo "FAIL a service was stopped"; FAIL=1; fi
db -d competition -c "UPDATE outbox_message SET event_type = 'allocation.finalized'"
refused "an event that nobody would receive" "competition holds unsent events of type allocation.finalized"
db -d competition -c "ALTER TABLE outbox_message RENAME COLUMN attempt_count TO renamed"
refused "events that cannot be read" "database competition cannot be read"
db -d competition -c "ALTER TABLE outbox_message RENAME COLUMN renamed TO attempt_count"
db -d competition -c "UPDATE outbox_message SET event_type = 'config.sync_test'"
config '{"FINANCIAL_ONE_ENABLED":"true"}' '{}'; refused "a switch set to true" "competition-service: FINANCIAL_ONE_ENABLED is not off"
config '{"FINANCIAL_ONE_ENABLED":"False-secret-ci"}' '{}'; refused "an ambiguous switch" "competition-service: FINANCIAL_ONE_ENABLED is not off"
config '{"FINANCIAL_ONE_ENABLED":"false"}' '{"FINANCIAL_OTHER":"secret-ci"}'; refused "another financial setting" "contract-service: FINANCIAL_OTHER is not off"
config '{"FINANCIAL_ONE_ENABLED":"false","EVENT_DEDUP_TTL_SECONDS":"600"}' '{}'; refused "an unapproved event retention" "competition-service: EVENT_DEDUP_TTL_SECONDS has a value"
config '{"FINANCIAL_ONE_ENABLED":"false"}' '{"EVENT_DEDUP_TTL_SECONDS":"604800"}'; refused "the approved one for another service" "contract-service: EVENT_DEDUP_TTL_SECONDS has a value"
echo '{}' >"$DIR/config.json"; refused "an empty configuration" "no service in the configuration"
# ---- What runs, and what happens to it ----
is() { if [[ "$2" == "$3" ]]; then echo "PASS $1"; else echo "FAIL $1: expected [$2], got [$3]"; FAIL=1; fi; }
stopped() { is "$1: the financial services are stopped" "0 0" "$(running competition-service) $(running contract-service)"; }
passes() { # name, expected line, arguments
  local out; if out=$(bash "$SCRIPT" "${@:3}" 2>&1) && grep -qF "$2" <<<"$out"; then echo "PASS $1"; else echo "FAIL $1: $out"; FAIL=1; fi; }
good
# Every row is moved and moved back, so the dump compared below keeps its order.
db -d opportunity -c "UPDATE opportunity SET end_time = end_time + interval '2 hours'"
passes "a published opportunity before its end is not counted" "rows never_activated_past_end=0"
is "and gives no warning" 0 "$(bash "$SCRIPT" 2>&1 | grep -c WARNING || true)"
db -d opportunity -c "UPDATE opportunity SET end_time = end_time - interval '2 hours'"
# An old container keeps a switch although the configuration of the new release is off.
define contract-service "$A" true; up contract-service; old=$(real ps -q contract-service)
refused "an old container with a switch on" "contained service=contract-service reason=switched_on"
stopped "after that"
is "other services keep running" 1 "$(running opportunity-service)"
is "the old container is kept for the investigation" "$old" "$(docker ps -aq --no-trunc --filter "id=$old")"
is "no record and no message was changed by it" "$before" "$(state)"
passes "the next dispatch may recover" "release_state=incomplete"
stopped "until the release has finished"
ARGS=(--after "$B"); refused "a stopped service is not a finished release" "is not running as intended"
# As deploy-vps does it: the others first, then the financial services, then the two checks.
for s in "${SERVICES[@]}"; do define "$s" "$B" false; done; up identity-service opportunity-service notification-service audit-service config-service
ARGS=(--before "$B"); refused "the financial services wait for an Admin panel of the old revision" "is not running as intended"
up admin-panel; passes "the others run the release" "before=PASS services=6 revision=$B" --before "$B"; stopped "still"
up; passes "the financial services have started" "started=PASS services=8 revision=$B" --started "$B"
is "the release is not complete yet" yes "$([[ -e "$MARK" ]] && echo yes)"
passes "a run that was cut off, although one revision runs everywhere" "release_state=incomplete"; stopped "after that"
up; passes "the recovered release" "after=PASS services=8 revision=$B" --after "$B"
passes "the last check prints what the release left" "after_counts opportunity_unsent_events=no_table competition_unsent_events=1 invoices=1 payment_queues=1 payment_bindings=1" --after "$B"
RABBIT=false passes "a broker that cannot be read is not zero" "after_counts=unreadable" --after "$B"
MAIN_PG=false passes "a database that cannot be read is not zero" "after_counts=unreadable" --after "$B"
passes "a complete release" "release_state=consistent"
is "a complete release is left alone" 8 "$(real ps -q --status running | wc -l)"
ARGS=(--before "$B"); define config-service "$B" true; up config-service
refused "a switch in another service before the start" "service=config-service financial=on=FINANCIAL_ONE_ENABLED"
is "that service is stopped" 0 "$(running config-service)"; release "$B"
ARGS=(--after "$A"); refused "another revision than the released one" "is not running as intended"; stopped "after that"
ARGS=(--after main); refused "a revision that is no commit" "needs the full commit"
# The value is set by the start command: the container configuration still says false.
ARGS=(--after "$B"); release "$B"; define opportunity-service "$B" false 'export EVENT_DEDUP_TTL_SECONDS=600; '; up opportunity-service
refused "a value set by the start command" "service=opportunity-service financial=on=EVENT_DEDUP_TTL_SECONDS"
is "the service that had it is stopped" 0 "$(running opportunity-service)"; stopped "after that"
release "$B"; define contract-service "$B" false 'export EVENT_DEDUP_TTL_SECONDS=604800; '; up contract-service
refused "the approved value in another service" "service=contract-service financial=on=EVENT_DEDUP_TTL_SECONDS"
release "$B"; for s in opportunity-service competition-service; do define "$s" "$B" false 'export EVENT_DEDUP_TTL_SECONDS=604800; '; up "$s"; done
config '{"FINANCIAL_ONE_ENABLED":"false","EVENT_DEDUP_TTL_SECONDS":"604800"}' '{}'
passes "the approved value in its two services" "after=PASS services=8 revision=$B" --after "$B"; good
# The payment of a synthetic invoice (D-362 item 4): three exact settings, each in its service, on stage only.
PUBLISH='export FINANCIAL_PAYMENT_PUBLISHER_ENABLED=true FINANCIAL_PAYMENT_REQUIRED_QUEUES=competition-service.inbox; '
APPLY='export FINANCIAL_PAYMENT_EVENTS_ENABLED=true; '
payment() { # competition environment name, contract environment name, further contract settings
  config "{\"HAMSU_APP_ENV\":\"$1\",\"FINANCIAL_ONE_ENABLED\":\"false\",\"FINANCIAL_PAYMENT_EVENTS_ENABLED\":\"true\"}" \
    "{\"HAMSU_APP_ENV\":\"$2\",\"FINANCIAL_PAYMENT_PUBLISHER_ENABLED\":\"true\",\"FINANCIAL_PAYMENT_REQUIRED_QUEUES\":\"${3:-competition-service.inbox}\"}"; }
release "$B"; define competition-service "$B" false "export HAMSU_APP_ENV=stage; $APPLY"; define contract-service "$B" false "export HAMSU_APP_ENV=stage; $PUBLISH"; up competition-service contract-service
payment stage stage; passes "the synthetic payment on stage" "after=PASS services=8 revision=$B" --after "$B"
ARGS=()
payment production stage; refused "the payment events in production" "competition-service: FINANCIAL_PAYMENT_EVENTS_ENABLED is not off"
release "$B"; payment stage development; refused "the payment publisher in development" "contract-service: FINANCIAL_PAYMENT_PUBLISHER_ENABLED is not off"
payment stage stage other-secret-ci; refused "another queue for the payment publisher" "contract-service: FINANCIAL_PAYMENT_REQUIRED_QUEUES is not off"
config '{"HAMSU_APP_ENV":"stage","FINANCIAL_PAYMENT_EVENTS_ENABLED":"TRUE-secret-ci"}' '{}'; refused "another word for the payment events" "competition-service: FINANCIAL_PAYMENT_EVENTS_ENABLED is not off"
config '{"HAMSU_APP_ENV":"stage","FINANCIAL_PAYMENT_PUBLISHER_ENABLED":"true"}' '{}'; refused "the payment publisher in another service" "competition-service: FINANCIAL_PAYMENT_PUBLISHER_ENABLED is not off"
config '{"HAMSU_APP_ENV":"stage","FINANCIAL_INVOICE_DETAIL_READ_ENABLED":"true"}' '{}'; refused "another financial switch on stage" "competition-service: FINANCIAL_INVOICE_DETAIL_READ_ENABLED is not off"
good
for name in '' 'export HAMSU_APP_ENV=production; '; do
  release "$B"; define competition-service "$B" false "$name$APPLY"; up competition-service
  refused "a process that applies payments and is not on stage (${name:-no name})" "service=competition-service financial=on=FINANCIAL_PAYMENT_EVENTS_ENABLED"; stopped "after that"
done
release "$B"; define opportunity-service "$B" false "export HAMSU_APP_ENV=stage; $APPLY"; up opportunity-service
refused "the payment events in another process" "service=opportunity-service financial=on=FINANCIAL_PAYMENT_EVENTS_ENABLED"
# A second container of the same service, outside the current definition.
ARGS=(); release "$B"
docker run -d --label "com.docker.compose.project=$PROJECT" --label com.docker.compose.service=competition-service \
  --label "org.opencontainers.image.revision=$B" -e FINANCIAL_ONE_ENABLED=secret-ci "$NODE" node -e "$IDLE" >/dev/null
refused "a second container with a switch on" "service=competition-service financial=on=FINANCIAL_ONE_ENABLED"; stopped "after that"
docker ps -aq --filter "label=com.docker.compose.project=$PROJECT" | xargs -r docker rm -f >/dev/null
# Two revisions: an earlier release stopped half way.
release "$A"; define identity-service "$B" false; up identity-service
passes "services of two revisions" "release_state=incomplete"; stopped "after that"
is "identity-service keeps running" 1 "$(running identity-service)"
# A container that never stays up cannot be read.
release "$A"; define contract-service "$A" false 'exit 1; '; up contract-service
passes "a service that keeps restarting" "service=contract-service financial=unreadable"; stopped "after that"
# The hold itself.
release "$A"; ARGS=(--hold)
printf '#!/usr/bin/env bash\nif [[ "$1" == stop ]]; then exit 1; fi\nexec docker "$@"\n' >"$DIR/no-stop"; chmod +x "$DIR/no-stop"
DOCKER="$DIR/no-stop" refused "a hold that does not take effect" "still runs and could not be stopped"
# opportunity-service has a switch on and cannot be stopped: the financial services are stopped first.
define opportunity-service "$A" true; up opportunity-service; ARGS=()
keep=$(real ps -q --no-trunc opportunity-service)
printf '#!/usr/bin/env bash\nif [[ "$*" == "stop %s" ]]; then exit 1; fi\nexec docker "$@"\n' "$keep" >"$DIR/no-stop"
DOCKER="$DIR/no-stop" refused "another service that cannot be stopped" "opportunity-service still runs and could not be stopped"
stopped "nevertheless"; release "$A"; ARGS=(--hold)
rm -rf "$DIR/root/var"; : >"$DIR/root/var"; refused "a mark that cannot be written" "the mark of an unfinished release cannot be written"
stopped "nevertheless"; rm "$DIR/root/var"; mkdir "$DIR/root/var"; release "$A"
DOCKER=false refused "a hold that cannot be checked" "the hold is not confirmed"
# deploy-vps.yml: the lines between the marks, then a service comes back, then the run ends.
mkdir -p "$DIR/host/infra"; ln -s "$ROOT/infra/scripts" "$DIR/host/infra/scripts"; ln -s "$ROOT/infra/security" "$DIR/host/infra/security"
{ echo 'set -euo pipefail'; sed -n '/# hold:begin/,/# hold:end/p' "$ROOT/.github/workflows/deploy-vps.yml" | sed 's/^            //'
  echo '[[ "$(docker ps -q --filter "label=com.docker.compose.project=$PROJECT" | wc -l)" == 6 ]] || echo "NOT HELD"; docker start $(docker ps -aq --filter "label=com.docker.compose.project=$PROJECT") >/dev/null; echo STARTED'
} >"$DIR/begin"
ending() { # name, how the run ends, running services afterwards
  release "$A"; { cat "$DIR/begin"; echo "$2"; } >"$DIR/run"
  local out; out=$(cd "$DIR/host" && bash "$DIR/run" 2>&1) || true
  if grep -q STARTED <<<"$out" && ! grep -q 'NOT HELD' <<<"$out"; then echo "PASS $1: held from the first change"; else echo "FAIL $1: $out"; FAIL=1; fi
  is "$1: services that run afterwards" "$3" "$(real ps -q --status running | wc -l)"; }
ending "a step fails" 'false; finished=1' 6
ending "the connection is cut" 'kill -HUP $$; sleep 5; finished=1' 6
# A command that is still running when the shell gets the signal must not start the services afterwards.
START='docker start $(docker ps -aq --filter "label=com.docker.compose.project=$PROJECT")'
ending "the connection is cut during a command" "bash infra/scripts/release-readiness.sh --hold >/dev/null; (sleep 1; kill -HUP \$\$) & bash -c 'sleep 4; $START'; sleep 5; finished=1" 6
sleep 5; is "nothing starts later" 6 "$(real ps -q --status running | wc -l)"
ending "the run is terminated" 'kill -TERM $$; sleep 5; finished=1' 6
# Nobody reads the output any more: writing to the closed pipe must not keep the second service running.
release "$A"; bash "$SCRIPT" --hold | true || true
stopped "a hold without a reader"
ending "the run finishes" 'finished=1' 8
is "deploy-vps ends the hold only after the last check" 'finished=1' \
  "$(sed -n '/release-readiness.sh --after/{n;s/^ *//;p}' "$ROOT/.github/workflows/deploy-vps.yml")"
is "no record and no message was changed by any of this" "$before" "$(state)"
ARGS=(); release "$A"
# An open competition or reservation: refused before anything is stopped, but a held release goes on.
good; for row in "competition_opportunity VALUES (3, 'open')" "allocation VALUES (3, 'provisional')"; do
  db -d competition -c "INSERT INTO $row"
  refused "a release while something is open: ${row%% *}" "competitions or reservations are open"
  is "nothing was stopped for it" 8 "$(real ps -q --status running | wc -l)"
  real stop contract-service >/dev/null 2>&1
  passes "an unfinished release may be completed: ${row%% *}" "release_state=incomplete"
  db -d competition -c "DELETE FROM ${row%% *} WHERE id = 3"; release "$A"
done
# The source check, as CI runs it.
order=$(grep -nE 'release-readiness.sh --(before|started|after)|up -d .*competition-service|bash infra/scripts/(service-identity-provision|postdeploy-verify).sh' "$ROOT/.github/workflows/deploy-vps.yml" | grep -oE -- '--(before|started|after)|competition-service|service-identity-provision|postdeploy-verify' | paste -sd' ')
is "deploy-vps starts the financial services once, after provisioning, between two checks" \
  "service-identity-provision --before competition-service --started postdeploy-verify --after" "$order"
source_check() { # name, expected exit code, expected text, root
  local out rc=0; out=$(python3 "$ROOT/infra/security/check-financial-switches.py" --source "$4" <"$DIR/config.json" 2>&1) || rc=$?
  if [[ "$rc" == "$2" ]] && grep -qF "$3" <<<"$out"; then echo "PASS $1"; else echo "FAIL $1: rc=$rc $out"; FAIL=1; fi; }
good; source_check "a declared switch" 0 "financial_switches: OK" "$DIR/root"
config '{}' '{}'; source_check "a switch that the code reads and nobody declared" 1 'competition-service: FINANCIAL_ONE_ENABLED is not declared as "false"' "$DIR/root"
source_check "a missing source tree" 1 "no service source found" "$DIR/empty"
good; mkdir -p "$DIR/root/packages/shared/src"; echo '"FINANCIAL_TWO_ENABLED"' >"$DIR/root/packages/shared/src/a.ts"
source_check "a switch in a shared package" 1 "package shared: FINANCIAL_TWO_ENABLED belongs in a service" "$DIR/root"
good; rm -r "$DIR/root/packages"; echo 'ENV EVENT_DEDUP_TTL_SECONDS=600' >"$DIR/root/services/contract-service/Dockerfile"
source_check "a value in an image" 1 "image contract-service: a financial setting belongs in the Compose configuration" "$DIR/root"
good; MAIN_PG="docker exec -i $P psql -U nobody_ci" refused "an unreadable database" "database postgres cannot be read"
MAIN_PG="docker exec -i $P psql -U limited_ci" refused "an unreadable table" "database opportunity cannot be read"
RABBIT="docker exec $Q rabbitmqctl -n nobody@ci" refused "an unreadable broker" "the broker cannot be read"
exit "$FAIL"
