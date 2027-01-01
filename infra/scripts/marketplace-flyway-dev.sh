#!/usr/bin/env bash
# Development Flyway migrations for opportunity-, competition-, config-, contract-, notification- and audit-service (D-084).
# Authorized Linux host only; deploy-vps runs it after identity is ready and before the two
# services are recreated. Idempotent: a database already at the latest version is validated only.
#
# Safeguards (owner authorization 2026-12-23):
#   - the hardened Flyway image (D-132): infra/docker/flyway, built here from the digest-pinned
#     official 13.15.0 that ci.yml uses; the base reference is checked on the built image
#   - each database must exist and be owned by the migration user
#   - a database without Flyway history must be empty; anything else is drift and stops here
#   - every database is checked and validated (pending migrations allowed) before any database
#     is migrated, so drift in one stops the run with nothing changed in the others
#   - validate after every migrate (nothing pending)
#   - clean is disabled; no baseline, repair or out-of-order run is ever issued
# The server password comes from the Compose secret file into the container environment only;
# it is never printed or put on a command line. Outputs are status lines only.
# Option --check: the first phase only; nothing is migrated.
# COMPOSE, PG_EXEC, HAMSU_BACKEND_NETWORK, PASSWORD_FILE and ENV_FILE are overridable for isolated tests.
set -euo pipefail

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
FLYWAY_IMAGE="${FLYWAY_IMAGE:-hamsu/flyway:13.15.0}"
FLYWAY_CONTEXT="${FLYWAY_CONTEXT:-$ROOT/infra/docker/flyway}"
FLYWAY_BASE="flyway/flyway:13.15.0@sha256:9066bae496d1a249a5e70d181e6cf9e0cf3541f7aa9c910c9be28c80cae2e824"
COMPOSE="${COMPOSE:-$(HAMSU_ROOT="$ROOT" bash "$(dirname "${BASH_SOURCE[0]}")/compose-files.sh")}"
NETWORK="${HAMSU_BACKEND_NETWORK:-hamsu-dev_backend-net}"
PASSWORD_FILE="${PASSWORD_FILE:-$ROOT/infra/secrets/postgres_password}"
ENV_FILE="${ENV_FILE:-$ROOT/.env}"
PG_USER="hamsu"
SERVICES=(opportunity competition config contract notification audit)

log() { echo "marketplace_flyway: $*"; }
fail() { echo "marketplace_flyway: FAIL — $*" >&2; exit 1; }

[[ -s "$PASSWORD_FILE" ]] || fail "database secret file missing"
docker network inspect "$NETWORK" >/dev/null 2>&1 || fail "network $NETWORK not found"
grep -qx "FROM ${FLYWAY_BASE}" "$FLYWAY_CONTEXT/Dockerfile" || fail "Flyway Dockerfile is not on the pinned base"
# Built once per Dockerfile: a build asks Docker Hub for the base even when nothing changed, and this script
# also runs while a release holds the financial services. Another Dockerfile builds anew, without the cache: a
# cached layer would keep the old operating-system packages under the new label.
recipe="$(sha256sum <"$FLYWAY_CONTEXT/Dockerfile" | cut -d' ' -f1)"
built_from="$(docker image inspect --format '{{index .Config.Labels "hamsu.recipe"}}' "$FLYWAY_IMAGE" 2>/dev/null || true)"
if [[ "$built_from" != "$recipe" ]]; then
  docker build -q --no-cache --label "hamsu.recipe=$recipe" -t "$FLYWAY_IMAGE" "$FLYWAY_CONTEXT" >/dev/null || fail "cannot build $FLYWAY_IMAGE"
fi
[[ "$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.base.name"}}' "$FLYWAY_IMAGE")" == "$FLYWAY_BASE" ]] \
  || fail "built Flyway image does not record the pinned base"

PG_EXEC="${PG_EXEC:-$COMPOSE exec -T postgres}"
psql_main() { $PG_EXEC psql -U "$PG_USER" -v ON_ERROR_STOP=1 -At "$@"; }

# Over the network address, because the server trusts its own loopback without a password.
signs_in() {
  printf '%s\n' "$1" | $PG_EXEC sh -c 'read -r PGPASSWORD; export PGPASSWORD; psql -h "$(hostname -i | cut -d" " -f1)" -U "$1" -d postgres -c "SELECT 1"' sh "$PG_USER" >/dev/null 2>&1
}
FLYWAY_PASSWORD="$(cat "$PASSWORD_FILE")"
# A release that was cut while the password changed (runtime-secrets.py) can leave the file behind .env.
if ! signs_in "$FLYWAY_PASSWORD"; then
  newer="$(sed -n 's/^POSTGRES_PASSWORD=//p' "$ENV_FILE" 2>/dev/null | tail -1)" || true
  if [[ -n "$newer" ]] && signs_in "$newer"; then FLYWAY_PASSWORD="$newer"; fi
fi
export FLYWAY_PASSWORD
fly() {
  local service="$1"; shift
  docker run --rm --network "$NETWORK" -e FLYWAY_PASSWORD \
    -v "$ROOT/services/${service}-service/flyway/sql:/flyway/sql:ro" \
    "$FLYWAY_IMAGE" \
    -url="jdbc:postgresql://postgres:5432/${service}" -user="$PG_USER" \
    -locations=filesystem:/flyway/sql -cleanDisabled=true -baselineOnMigrate=false -outOfOrder=false \
    "$@"
}
# Runs one Flyway command; on failure prints Flyway's own messages (no credentials) and stops.
step() {
  local service="$1" what="$2"; shift 2
  local out
  if ! out="$(fly "$service" "$@" 2>&1)"; then
    printf '%s\n' "$out" | grep -E 'ERROR|WARN|Validate|Migration|Detected|checksum' | tail -15 >&2 || true
    fail "${service}: ${what} failed"
  fi
}
version() {
  psql_main -d "$1" -c "SELECT COALESCE(MAX(version::int), 0) FROM flyway_schema_history WHERE success AND version IS NOT NULL"
}

# Phase 1: nothing is changed. Every database must pass before the first migrate.
declare -A OWNER BEFORE
for service in "${SERVICES[@]}"; do
  owner="$(psql_main -d postgres -c "SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = '${service}'")"
  [[ -n "$owner" ]] || fail "${service}: database does not exist"
  [[ "$owner" == "$PG_USER" ]] || fail "${service}: database owner is not ${PG_USER}"
  history="$(psql_main -d "$service" -c "SELECT to_regclass('public.flyway_schema_history') IS NOT NULL")"
  if [[ "$history" == "t" ]]; then
    failed="$(psql_main -d "$service" -c "SELECT count(*) FROM flyway_schema_history WHERE NOT success")"
    [[ "$failed" == "0" ]] || fail "${service}: failed migrations recorded; manual review required"
    before="$(version "$service")"
    step "$service" "validate before migrate (checksum or history drift)" validate -ignoreMigrationPatterns='*:pending'
  else
    objects="$(psql_main -d "$service" -c "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema','pg_toast') AND n.nspname NOT LIKE 'pg_temp%' AND n.nspname NOT LIKE 'pg_toast_temp%'")"
    [[ "$objects" == "0" ]] || fail "${service}: ${objects} objects without Flyway history (schema drift)"
    before=0
  fi
  # V8 binds fee conditions at publication and never afterwards, and the first synchronization
  # replaces hand-placed settings. Existing rows need a decision of the owner first.
  # Only the two consumers have these tables; the others do not.
  if [[ ( "$service" == opportunity || "$service" == competition ) && "$before" -ge 2 && "$before" -lt 8 ]]; then
    case "$service" in
      opportunity) published="SELECT count(*) FROM opportunity WHERE published_at IS NOT NULL" ;;
      competition) published="SELECT count(*) FROM competition_opportunity" ;;
    esac
    settings="$(psql_main -d "$service" -c "SELECT count(*) FROM config_local_read_model")"
    published="$(psql_main -d "$service" -c "$published")"
    log "service=${service} settings_rows=${settings} published_rows=${published}"
    [[ "$settings" == 0 && "$published" == 0 ]] || fail "${service}: rows from before V8 need an owner decision; nothing was changed"
  fi
  # competition V10 numbers no existing invoice and stops on one (D-180). Checked here, so that it
  # stops before any database is migrated, not after the others were.
  if [[ "$service" == "competition" && "$before" -lt 10 && -f "$ROOT/services/competition-service/flyway/sql/V10__invoice_number.sql" ]]; then
    if [[ "$(psql_main -d competition -c "SELECT to_regclass('public.invoice') IS NOT NULL")" == "t" ]]; then
      invoices="$(psql_main -d competition -c "SELECT count(*) FROM invoice")"
      [[ "$invoices" == "0" ]] || fail "competition: ${invoices} invoice(s) exist; V10 numbers no existing invoice. Nothing was migrated; a historical-numbering assessment and owner approval are needed"
      log "service=competition invoices=0 v10_gate=ok"
    fi
  fi
  # From V8 on, a published record always carries its fee conditions (D-155). One without them
  # can never be activated, offered on or allocated, so it stops the release for a decision.
  # Only the two consumers have such records; the others do not.
  if [[ ( "$service" == opportunity || "$service" == competition ) && "$before" -ge 8 ]]; then
    case "$service" in
      opportunity) unbound="SELECT count(*) FROM opportunity WHERE state IN ('Published', 'Active') AND fee_conditions IS NULL" ;;
      competition) unbound="SELECT count(*) FROM competition_opportunity WHERE fee_conditions IS NULL" ;;
    esac
    unbound="$(psql_main -d "$service" -c "$unbound")"
    [[ "$unbound" == 0 ]] || fail "${service}: ${unbound} records without bound fee conditions; nothing was changed"
  fi
  OWNER[$service]="$owner"
  BEFORE[$service]="$before"
done

# Before identity knows trading parties (its V12, D-172) every recorded party id is of an older kind and
# nothing translates it. Such records need a decision of the owner first; drafts count too.
rows_of() {
  if [[ "$(psql_main -d "$1" -c "SELECT to_regclass('public.$2') IS NOT NULL")" == t ]]; then psql_main -d "$1" -c "SELECT count(*) FROM $2"; else echo 0; fi
}
parties=0
if [[ "$(psql_main -d identity -c "SELECT to_regclass('public.schema_bootstrap') IS NOT NULL")" == t ]]; then
  parties="$(psql_main -d identity -c "SELECT count(*) FROM schema_bootstrap WHERE filename = 'V12__trading_party.sql'")"
fi
if [[ "$parties" == 0 ]]; then
  for entry in opportunity:opportunity competition:competition_opportunity competition:allocation competition:invoice; do
    rows="$(rows_of "${entry%:*}" "${entry#*:}")"
    log "before trading parties: ${entry#*:} rows=${rows}"
    [[ "$rows" == 0 ]] || fail "${entry%:*}: ${rows} rows of ${entry#*:} name parties from before trading parties; nothing was changed"
  done
fi
log "precheck=ok databases=${#SERVICES[@]}"
if [[ "${1:-}" == --check ]]; then exit 0; fi

# Phase 2: migrate, one database at a time. Flyway runs each migration in its own transaction.
for service in "${SERVICES[@]}"; do
  step "$service" migrate migrate
  step "$service" "validate after migrate" validate
  after="$(version "$service")"
  log "service=${service} owner=${OWNER[$service]} version_before=${BEFORE[$service]} version_after=${after} validate=ok"
done
unset FLYWAY_PASSWORD
log "PASS image=${FLYWAY_IMAGE} id=$(docker image inspect --format '{{.Id}}' "$FLYWAY_IMAGE")"
