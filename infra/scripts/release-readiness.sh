#!/usr/bin/env bash
# What a financial release must know about this host. Authorized Linux host or CI; read-only.
#
#   release-readiness.sh             before a release changes anything: configuration, then facts
#   release-readiness.sh --switches  after the release: configuration and running containers
#
# Every FINANCIAL_* switch must be off in the configuration that the release starts, server .env
# included, and afterwards in every application container. Before the release the running containers
# are only reported: a release that turns a switch off or replaces a stopped service must be possible.
# Not covered: competition-service issues an invoice when a competition closes, and has no switch for
# that. What keeps it from happening is that nobody may take part yet; the invoice count shows it.
#
# The other facts (databases, row counts, queues) are printed and decide nothing here. The migration
# check of a release refuses what its migrations cannot take; the rest is for the person who releases.
# A database or broker that cannot be read is an error. Deployment logs are public: names of this
# repository and counts are printed, never a value, a message or a row.
# Overridable for tests: COMPOSE, MAIN_PG, RABBIT.
set -euo pipefail
shopt -s inherit_errexit # a failed read inside $(...) must not become an empty answer

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
COMPOSE="${COMPOSE:-docker compose -f $ROOT/docker-compose.dev.yml -f $ROOT/docker-compose.vault.yml}"
MAIN_PG="${MAIN_PG:-$COMPOSE exec -T postgres psql -U hamsu}"
RABBIT="${RABBIT:-$COMPOSE exec -T rabbitmq rabbitmqctl}"
fail() { echo "readiness: FAIL - $*" >&2; exit 1; }

$COMPOSE config --format json 2>/dev/null </dev/null | python3 "$(dirname "$0")/../security/check-financial-switches.py" \
  || fail "the configuration does not keep every financial capability off"
# Prints the names of the switches that are not off, inside the container; the values stay there.
NOT_OFF='const e=process.env;process.stdout.write("on="+Object.keys(e).filter(k=>k.startsWith("FINANCIAL_")?!["","false"].includes(e[k]):k==="EVENT_DEDUP_TTL_SECONDS"&&e[k]!=="").join(","))'
problems=0
for service in identity-service opportunity-service competition-service contract-service notification-service audit-service config-service admin-panel; do
  state=$($COMPOSE exec -T "$service" node -e "$NOT_OFF" </dev/null 2>/dev/null) || state=unreadable
  if [[ "$state" != "on=" ]]; then problems=$((problems + 1)); echo "readiness: running service=$service financial=$state"; fi
done
echo "readiness: financial_switches configuration=off running_not_off=$problems"
if [[ "${1:-}" == --switches ]]; then
  [[ "$problems" == 0 ]] || fail "a container does not run with every financial capability off"
  exit 0
fi

sql() { $MAIN_PG -d "$1" -v ON_ERROR_STOP=1 -qAt -c 'SET default_transaction_read_only = on' -c "$2" </dev/null 2>/dev/null || fail "database $1 cannot be read"; }
# Arguments: database, table, condition. "no_table" is not zero rows.
rows() {
  local present; present=$(sql "$1" "SELECT to_regclass('public.$2') IS NOT NULL")
  if [[ "$present" == t ]]; then sql "$1" "SELECT count(*) FROM $2 WHERE $3"; else echo no_table; fi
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
  settings=$(rows opportunity config_local_read_model true)
  unsent=$(rows opportunity outbox_message "published_at IS NULL")
  echo "readiness: rows published_opportunities=$published opportunity_settings=$settings opportunity_unsent_events=$unsent"
fi
if [[ "${exists[competition]}" == 1 ]]; then
  competitions=$(rows competition competition_opportunity true)
  invoices=$(rows competition invoice true)
  settings=$(rows competition config_local_read_model true)
  unsent=$(rows competition outbox_message "published_at IS NULL")
  echo "readiness: rows competitions=$competitions invoices=$invoices competition_settings=$settings competition_unsent_events=$unsent"
fi

# Listing takes no message from a queue. "payment" counts bindings that would route a payment event.
queues=$($RABBIT -q list_queues --no-table-headers name messages </dev/null 2>/dev/null) || fail "the broker cannot be read"
bindings=$($RABBIT -q list_bindings --no-table-headers source_name destination_name routing_key </dev/null 2>/dev/null) || fail "the broker cannot be read"
while read -r name messages; do
  if [[ -n "$name" ]]; then echo "readiness: queue=$name messages=$messages"; fi
done <<<"$queues"
echo "readiness: payment_queues=$(grep -c 'payment' <<<"$queues" || true) payment_bindings=$(awk -F'\t' '$1 != "" && $3 ~ /^(payment\.|#|\*)/' <<<"$bindings" | wc -l)"
echo "readiness: PASS read_only=yes"
