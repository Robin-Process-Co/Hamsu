#!/usr/bin/env bash
# Keeps financial processing off before, during and after a release. Authorized Linux host or CI.
#
#   release-readiness.sh               before a release changes anything
#   release-readiness.sh --hold        when it starts to change things, and when it ends early
#   release-readiness.sh --before SHA  before the financial services start: all others run SHA, all off
#   release-readiness.sh --started SHA right after: every service runs SHA with everything off
#   release-readiness.sh --after SHA   the last step: the same again, and the release is complete
#
# What counts is what runs: the environment of the processes in every container of every application
# service, containers left over from an earlier release included, not only the intended configuration.
# "Off" means that no FINANCIAL_* value is set, "false" excepted, and no EVENT_DEDUP_TTL_SECONDS, except the
# approved 604800 in the two services it is approved for (TD-004): event consumers move no money by themselves.
# One more exception, the payment of a synthetic invoice (D-362 item 4): three exact settings, and only in a process
# whose own HAMSU_APP_ENV is "stage". The list is the one of check-financial-switches.py.
#
# Containing a service stops its containers and nothing else: no container, record, message or queue is
# removed, nothing is replayed, and "restart: unless-stopped" keeps it stopped. Work it had not finished
# waits in the database and the broker. Only the next release starts it again, as a new container.
#   - a service with something on is contained, and the release is refused. The next dispatch finds it
#     stopped and may go on: that is the recovery, and dispatching it is a decision of a person.
#   - the hold leaves a mark on the host that only a complete release removes, so a run that was cut off
#     is known as unfinished even when every service already has the same revision.
#   - that mark, services of different revisions, or a missing one, mean that an earlier release did not finish:
#     the financial services are contained until this release has finished.
#   - in a finished release, an open competition or reservation refuses the next one.
# competition-service issues an invoice when a competition closes, and there is no switch for that.
# Today it cannot happen because nobody may take part; stopping the service is what holds it back here.
#
# The other facts (databases, row counts, queues) are printed and decide nothing here. The migration
# check of a release refuses what its migrations cannot take; the rest is for the person who releases.
# A database or broker that cannot be read is an error. Deployment logs are public: names of this
# repository, revisions and counts are printed, never a value, a message or a row.
# Containers are found by the labels that Compose gives them; one started by hand under another name and
# without these labels is not seen.
# Overridable for tests: HAMSU_ROOT, COMPOSE, PROJECT, DOCKER, MAIN_PG, RABBIT.
set -euo pipefail
shopt -s inherit_errexit # a failed read inside $(...) must not become an empty answer

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
COMPOSE="${COMPOSE:-$(HAMSU_ROOT="$ROOT" bash "$(dirname "${BASH_SOURCE[0]}")/compose-files.sh")}"
PROJECT="${PROJECT:-hamsu-dev}"
DOCKER="${DOCKER:-docker}"
MAIN_PG="${MAIN_PG:-$COMPOSE exec -T postgres psql -U hamsu}"
RABBIT="${RABBIT:-$COMPOSE exec -T rabbitmq rabbitmqctl}"
SERVICES=(identity-service opportunity-service competition-service contract-service notification-service audit-service config-service admin-panel)
FINANCIAL=(competition-service contract-service)
MARK="$ROOT/var/release-unfinished"
fail() { echo "readiness: FAIL - $*" >&2; exit 1; }

# Every running or restarting container of a service, `compose run` and older ones included.
containers() { $DOCKER ps -q --no-trunc --filter "label=com.docker.compose.project=$PROJECT" --filter "label=com.docker.compose.service=$1"; }
# Arguments: reason, services. Stops all of them before it prints anything: when the connection of the
# release is gone, the first line of output ends this script.
contain() {
  local reason="$1" service id left; shift
  for service in "$@"; do
    for id in $(containers "$service"); do $DOCKER stop "$id" >/dev/null 2>&1 || true; done
  done
  for service in "$@"; do
    left=$(containers "$service") || fail "the containers of $service cannot be listed; the hold is not confirmed"
    [[ -z "$left" ]] || fail "$service still runs and could not be stopped; stop it by hand before anything else"
    echo "readiness: contained service=$service reason=$reason"
  done
}
# Arguments: reason, further services. Everything is stopped before any failure ends the script.
hold() {
  local marked=1; { mkdir -p "$(dirname "$MARK")" && : >"$MARK"; } 2>/dev/null || marked=0
  contain "$1" "${FINANCIAL[@]}" "${@:2}"
  [[ "$marked" == 1 ]] || fail "the mark of an unfinished release cannot be written"
}

# Runs in the container and prints the names that are not off; the values stay there. It reads the
# environment of each process (argument: the service): a start command can set what the container configuration does not show.
NOT_OFF='const fs=require("fs"),on=new Set();let main=false;
const PAY={"contract-service":["FINANCIAL_PAYMENT_PUBLISHER_ENABLED=true","FINANCIAL_PAYMENT_REQUIRED_QUEUES=competition-service.inbox"],"competition-service":["FINANCIAL_PAYMENT_EVENTS_ENABLED=true"]}[process.argv[1]]||[];
for(const p of fs.readdirSync("/proc")){if(!/^[0-9]+$/.test(p))continue;let t;try{t=fs.readFileSync("/proc/"+p+"/environ","utf8")}catch{continue}
const all=t.split("\0"),env=all.filter(l=>l.startsWith("HAMSU_APP_ENV=")),stage=env.length===1&&env[0]==="HAMSU_APP_ENV=stage";
for(const l of all){const i=l.indexOf("="),k=l.slice(0,i),v=l.slice(i+1);if(p==="1"&&k==="PATH")main=true;
if(k.startsWith("FINANCIAL_")?!["","false"].includes(v)&&!(stage&&PAY.includes(l)):k==="EVENT_DEDUP_TTL_SECONDS"&&v!==""&&!(v==="604800"&&["opportunity-service","competition-service"].includes(process.argv[1])))on.add(k)}}
if(!main)process.exit(1);process.stdout.write("on="+[...on].sort().join(","))'
effective() {
  local i answer
  for i in 1 2 3; do
    if answer=$($DOCKER exec "$1" node -e "$NOT_OFF" "$2" </dev/null 2>/dev/null); then echo "$answer"; return; fi
    sleep 1
  done
  echo unreadable
}

# Fills SWITCHED_ON, UNREADABLE and MISSING with services and REVISIONS with what runs.
declare -A SWITCHED_ON=() UNREADABLE=() REVISIONS=()
MISSING=()
look() {
  local service id ids state revision
  for service in "${SERVICES[@]}"; do
    ids=$(containers "$service") || fail "the containers of $service cannot be listed"
    if [[ -z "$ids" ]]; then MISSING+=("$service"); echo "readiness: running service=$service state=not_running"; continue; fi
    for id in $ids; do
      state=$(effective "$id" "$service")
      revision=$($DOCKER inspect -f '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "$id")
      REVISIONS["${revision:-none}"]=1
      case "$state" in
        on=) ;;
        unreadable) UNREADABLE[$service]=1 ;;
        *) SWITCHED_ON[$service]=1 ;;
      esac
      if [[ "$state" != "on=" ]]; then echo "readiness: running service=$service financial=$state"; fi
    done
  done
  echo "readiness: running switched_on=${#SWITCHED_ON[@]} unreadable=${#UNREADABLE[@]} not_running=${#MISSING[@]} revisions=$(printf '%s\n' "${!REVISIONS[@]}" | cut -c1-12 | sort | paste -sd, -)"
}
configuration_off() { $COMPOSE config --format json 2>/dev/null </dev/null | python3 "$(dirname "$0")/../security/check-financial-switches.py"; }

# A call that hangs counts as a failed read.
sql() { timeout 60 $MAIN_PG -d "$1" -v ON_ERROR_STOP=1 -qAt -c 'SET default_transaction_read_only = on' -c "$2" </dev/null 2>/dev/null || fail "database $1 cannot be read"; }
# Arguments: database, table, condition. "no_table" is not zero rows.
rows() {
  local present; present=$(sql "$1" "SELECT to_regclass('public.$2') IS NOT NULL") || return 1
  if [[ "$present" == t ]]; then sql "$1" "SELECT count(*) FROM $2 WHERE $3"; else echo no_table; fi
}
# Listing takes no message from a queue. "payment" counts bindings that would route a payment event.
read_broker() {
  queues=$(timeout 60 $RABBIT -q list_queues --no-table-headers name messages </dev/null 2>/dev/null) &&
    bindings=$(timeout 60 $RABBIT -q list_bindings --no-table-headers source_name destination_name routing_key </dev/null 2>/dev/null)
}
payment_routes() { echo "payment_queues=$(grep -c 'payment' <<<"$queues" || true) payment_bindings=$(awk -F'\t' '$1 != "" && $3 ~ /^(payment\.|#|\*)/' <<<"$bindings" | wc -l)"; }
# What the new release left. For the reader only: the release is complete whatever it says.
after_counts() {
  local waiting unsent invoices
  if waiting=$(rows opportunity outbox_message "published_at IS NULL" 2>/dev/null) &&
    unsent=$(rows competition outbox_message "published_at IS NULL" 2>/dev/null) &&
    invoices=$(rows competition invoice true 2>/dev/null) && read_broker; then
    echo "readiness: after_counts opportunity_unsent_events=$waiting competition_unsent_events=$unsent invoices=$invoices $(payment_routes)"
  else
    echo "readiness: after_counts=unreadable"
  fi
}

case "${1:-}" in
  "") ;;
  --hold) hold release_in_progress; echo "readiness: hold=on"; exit 0 ;;
  --before | --started | --after)
    [[ "${2:-}" =~ ^[0-9a-f]{40}$ ]] || fail "$1 needs the full commit of the release"
    if [[ "$1" == --before ]]; then
      hold release_in_progress
      SERVICES=(identity-service opportunity-service notification-service audit-service config-service admin-panel)
    fi
    look
    ok=1
    configuration_off || ok=0
    if [[ ${#SWITCHED_ON[@]} -gt 0 || ${#UNREADABLE[@]} -gt 0 || ${#MISSING[@]} -gt 0 || "${!REVISIONS[*]}" != "$2" ]]; then ok=0; fi
    if [[ "$ok" == 0 ]]; then hold release_not_verified "${!SWITCHED_ON[@]}"; fail "the release is not running as intended with every financial capability off"; fi
    if [[ "$1" == --after ]]; then rm -f "$MARK"; fi
    echo "readiness: ${1#--}=PASS services=${#SERVICES[@]} revision=$2"
    if [[ "$1" == --after ]]; then after_counts; fi
    exit 0 ;;
  *) fail "unknown option $1" ;;
esac

look
refused=""
if [[ ${#SWITCHED_ON[@]} -gt 0 ]]; then
  state=incomplete
  hold switched_on "${!SWITCHED_ON[@]}"
  refused="a service ran with a financial capability on; it is stopped now"
elif [[ -e "$MARK" || ${#UNREADABLE[@]} -gt 0 || ${#MISSING[@]} -gt 0 || ${#REVISIONS[@]} -ne 1 ]]; then
  state=incomplete
  hold incomplete_release
else
  state=consistent
fi
release_state=$state
echo "readiness: release_state=$release_state"
configuration_off || refused="${refused:+$refused; }the configuration does not keep every financial capability off"

# Which events wait in an outbox. "attempts" stays 0 while the broker refuses the login. No payload.
# A synchronization alert may go out unheard. Any other event may not: while no consumer runs, the broker
# confirms and drops what no queue receives. An unfinished release was checked when it began and may be completed.
unsent_types() {
  local type count attempts waiting
  waiting=$(sql "$1" "SELECT concat_ws(' ', event_type, count(*), max(attempt_count)) FROM outbox_message WHERE published_at IS NULL GROUP BY event_type ORDER BY event_type")
  while read -r type count attempts; do
    if [[ -n "$type" ]]; then echo "readiness: unsent database=$1 event=$type count=$count attempts=$attempts"; fi
    if [[ -n "$type" && "$type" != config.sync_* && "$release_state" == consistent ]]; then refused="${refused:+$refused; }$1 holds unsent events of type $type, and no consumer would receive them"; fi
  done <<<"$waiting"
}
declare -A exists
for database in opportunity competition config contract; do
  exists[$database]=$(sql postgres "SELECT count(*) FROM pg_database WHERE datname = '$database'")
  if [[ "${exists[$database]}" != 1 ]]; then echo "readiness: database=$database state=missing"; continue; fi
  tables=$(sql "$database" "SELECT count(*) FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema')")
  failed=$(rows "$database" flyway_schema_history "NOT success")
  if [[ "$failed" == no_table ]]; then
    if [[ "$tables" == 0 ]]; then state=empty; else state=tables_without_history; fi
    version=none
  else
    if [[ "$failed" == 0 ]]; then state=migrated; else state=failed_migration; fi
    version=$(sql "$database" "SELECT COALESCE(max(version::int), 0) FROM flyway_schema_history WHERE success AND version IS NOT NULL")
  fi
  echo "readiness: database=$database state=$state version=$version tables=$tables"
done
if [[ "${exists[opportunity]}" == 1 ]]; then
  published=$(rows opportunity opportunity "published_at IS NOT NULL")
  opportunities=$(rows opportunity opportunity true)
  settings=$(rows opportunity config_local_read_model true)
  unsent=$(rows opportunity outbox_message "published_at IS NULL")
  echo "readiness: rows opportunities=$opportunities published_opportunities=$published opportunity_settings=$settings opportunity_unsent_events=$unsent"
  if [[ "$unsent" != no_table ]]; then unsent_types opportunity; fi
  # Still Published although its end has passed: it was never activated (TD-014). It is not changed and
  # does not stop a release; a person looks for the cause and decides what becomes of it.
  overdue=$(rows opportunity opportunity "state = 'Published' AND end_time <= now()")
  echo "readiness: rows never_activated_past_end=$overdue"
  if [[ "$overdue" =~ ^[1-9] ]]; then echo "readiness: WARNING - $overdue published opportunities were never activated and their end has passed; nothing was changed"; fi
fi
if [[ "${exists[competition]}" == 1 ]]; then
  competitions=$(rows competition competition_opportunity true)
  invoices=$(rows competition invoice true)
  settings=$(rows competition config_local_read_model true)
  unsent=$(rows competition outbox_message "published_at IS NULL")
  echo "readiness: rows competitions=$competitions invoices=$invoices competition_settings=$settings competition_unsent_events=$unsent"
  if [[ "$unsent" != no_table ]]; then unsent_types competition; fi
  # A release stops competition-service, and no rule extends a deadline for that (D-025). A held service
  # is not running any competition, so an unfinished release may always be completed.
  open=$(rows competition competition_opportunity "phase = 'open'")
  reserved=$(rows competition allocation "status = 'provisional'")
  echo "readiness: rows open_competitions=$open open_reservations=$reserved"
  if [[ "$release_state" == consistent && ! "$open $reserved" =~ ^(0|no_table)\ (0|no_table)$ ]]; then
    refused="${refused:+$refused; }competitions or reservations are open, and a release would stop them"
  fi
fi

read_broker || fail "the broker cannot be read"
while read -r name messages; do
  if [[ -n "$name" ]]; then echo "readiness: queue=$name messages=$messages"; fi
done <<<"$queues"
echo "readiness: $(payment_routes)"
users=$($RABBIT -q list_users --no-table-headers </dev/null 2>/dev/null) || fail "the broker cannot be read"
echo "readiness: broker_users=$(grep -c . <<<"$users" || true)"
[[ -z "$refused" ]] || fail "$refused"
echo "readiness: PASS"
