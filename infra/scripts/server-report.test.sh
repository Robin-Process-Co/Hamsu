#!/usr/bin/env bash
# server-report.sh against a real PostgreSQL: the migrated schemas without rows, then small tables with
# rows of every kind. CI or an isolated Linux host. Everything is disposable.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
P="hamsu-report-$$"
trap 'docker rm -f "$P" >/dev/null 2>&1 || true' EXIT
docker run -d --name "$P" -e POSTGRES_USER=hamsu -e POSTGRES_PASSWORD=server-secret-ci \
  postgres:16.16-alpine@sha256:a21b89cba8b1d2fde2c32d6bf5b50d540ab370ac05e93dfc63ad36a8893341ae >/dev/null
for _ in $(seq 1 60); do docker exec "$P" psql -h 127.0.0.1 -U hamsu -c 'SELECT 1' >/dev/null 2>&1 && break; sleep 1; done
db() { docker exec -i "$P" psql -U hamsu -v ON_ERROR_STOP=1 -qAt "$@" >/dev/null; }

QUANTITY_STEP_REPORT=$(base64 -w0 <"$ROOT/infra/scripts/quantity-step-report.sql")
PARTIAL_TERMS_REPORT=$(base64 -w0 <"$ROOT/infra/scripts/partial-terms-offers-report.sql")
export QUANTITY_STEP_REPORT PARTIAL_TERMS_REPORT MAIN_PG="docker exec -i $P psql -U hamsu" ADMIN_PG="docker exec -i $P psql -U hamsu"
report() { bash "$ROOT/infra/scripts/server-report.sh"; }
FAIL=0
check() { if [[ "$2" == "$3" ]]; then echo "PASS $1"; else echo "FAIL $1"; diff <(echo "$3") <(echo "$2") || true; FAIL=1; fi; }
refused() { local out; if out=$("${@:3}" 2>&1); then echo "FAIL $1: accepted"; FAIL=1; elif [[ "$out" == *"$2"* && "$out" != *"report: PASS"* ]]; then echo "PASS $1"; else echo "FAIL $1: $out"; FAIL=1; fi; }
state() { docker exec "$P" pg_dumpall -U hamsu | grep -v '^.\(un\)\?restrict' | sha256sum; }

refused "a server without the databases" "cannot be read" report
busy="$(mktemp -d)"; mkdir -p "$busy/var"; : >"$busy/var/release-run.lock"
exec 9>"$busy/var/release-run.lock"; flock 9
refused "while a release runs" "a release runs; nothing was read" env HAMSU_ROOT="$busy" bash "$ROOT/infra/scripts/server-report.sh" 9>&-
exec 9>&-; rm -rf "$busy"

# 1. The schemas that the services really have.
for d in admin opportunity competition; do db -c "CREATE DATABASE $d"; done
db -d admin <"$ROOT/infra/postgres/admin-schema.sql"
for d in opportunity competition; do
  while read -r file; do db -d "$d" -1 -f - <"$file"; done < <(find "$ROOT/services/$d-service/flyway/sql" -name 'V*.sql' | sort -V)
done
check "migrated schemas without rows" "$(report)" "report: admin_grants active=0 accounts=0
report: admin_audit_address newest=none last_day=no
report: quantity_step rows=0
report: partial_terms rows=0
report: PASS"

# 2. Rows of every kind.
for d in opportunity competition; do db -c "DROP DATABASE $d"; db -c "CREATE DATABASE $d"; done
db -d admin -c "INSERT INTO admin_permission_grant VALUES
  (gen_random_uuid(), 'person-secret-ci', 'smtp:manage', 'x', now(), NULL),
  (gen_random_uuid(), 'person-secret-ci', 'catalog:view', 'x', now(), NULL),
  (gen_random_uuid(), 'other-secret-ci', 'smtp:manage', 'x', now(), now())"
db -d opportunity -c "CREATE TABLE opportunity (opportunity_id TEXT, state TEXT, rule_version TEXT, is_remainder BOOLEAN DEFAULT false,
    qcap NUMERIC, qmin NUMERIC, quantity_step NUMERIC, min_allocation_quantity NUMERIC, min_total_allocation NUMERIC, start_time TIMESTAMPTZ,
    end_time TIMESTAMPTZ, divisible BOOLEAN DEFAULT true, automatic_extension_enabled BOOLEAN DEFAULT true, parent_opportunity_id TEXT, created_at TIMESTAMPTZ DEFAULT now());
  CREATE TABLE scheduled_job (job_type TEXT, aggregate_id TEXT, status TEXT);
  CREATE TABLE opportunity_state_history (opportunity_id TEXT, reason TEXT);
  INSERT INTO opportunity (opportunity_id, state, rule_version, qcap, qmin, quantity_step, min_allocation_quantity) VALUES
    ('id-secret-ci-1', 'Published', 'competition-v1', 77001, 10, 10, 10),
    ('id-secret-ci-2', 'Closed, allocated', 'competition-v1', 100, 10, 10, 10),
    ('id-secret-ci-3', 'Draft', NULL, 77001, 5, 10, 5),
    ('id-secret-ci-4', 'Draft', NULL, 77001, 5, 10, 5)"
db -d competition -c "CREATE TABLE competition_opportunity (opportunity_id TEXT, phase TEXT, outcome TEXT, rule_version TEXT, divisible BOOLEAN,
    remainder_requested_quantity NUMERIC, automatic_extension_enabled BOOLEAN, is_remainder BOOLEAN);
  CREATE TABLE offer (offer_id TEXT, opportunity_id TEXT, status TEXT, current_offer_version_id INT);
  CREATE TABLE offer_version (offer_version_id INT, version_no INT, quantity NUMERIC, all_or_nothing BOOLEAN, min_acceptable_quantity NUMERIC, registration_number INT);
  INSERT INTO competition_opportunity VALUES ('id-secret-ci-1', 'open', NULL, 'competition-v1', true, NULL, true, false);
  INSERT INTO offer VALUES ('offer-secret-ci', 'id-secret-ci-1', 'active', 1);
  INSERT INTO offer_version VALUES (1, 1, 77001, false, NULL, 1)"
audit() { db -d admin -c "INSERT INTO admin_panel_audit (panel_audit_id, timestamp, admin_actor_id, action, ip_address, status) VALUES (gen_random_uuid(), now() - interval '$1', 'person-secret-ci', 'x', $2, 'success')"; }
kind() { report | sed -n 's/^report: admin_audit_address //p'; }
audit '3 days' "'203.0.113.77'"; check "a public address of an earlier day" "$(kind)" "newest=public last_day=no"
audit '5 hours' "'172.18.0.77'"; check "an address inside the host" "$(kind)" "newest=internal last_day=yes"
audit '4 hours' "'::ffff:10.0.0.77'"; check "an address inside the host in the other notation" "$(kind)" "newest=internal last_day=yes"
audit '3 hours' "'address-secret-ci'"; check "a text that is no address" "$(kind)" "newest=unreadable last_day=yes"
audit '2 hours' "'2001:db8::77'"; audit '1 hour' NULL; check "a record without an address is passed over" "$(kind)" "newest=public last_day=yes"
before=$(state)
out=$(report)
check "counts by state and finding" "$out" 'report: admin_grants active=2 accounts=1
report: admin_audit_address newest=public last_day=yes
report: quantity_step list=1 state="Draft" finding=quantity_cap_not_a_multiple,minimum_offer_quantity_not_a_multiple,minimum_per_winner_not_a_multiple count=2
report: quantity_step list=1 state="Published" finding=quantity_cap_not_a_multiple count=1
report: quantity_step list=2 state="Closed, allocated" finding=closed_without_a_recorded_remainder_outcome_check_the_competition_report count=1
report: quantity_step list=2 state="Published" finding=not_started_under_an_earlier_version count=1
report: quantity_step rows=5
report: partial_terms list=1 state="open" finding=active_offer_under_partial_terms count=1
report: partial_terms list=2 state="open" finding=can_still_request_a_remainder count=1
report: partial_terms rows=2
report: PASS'
if grep -qE 'secret-ci|77001|smtp:manage|203\.0\.113|2001:db8' <<<"$out"; then echo "FAIL the output holds a row"; FAIL=1; else echo "PASS no identifier, address, permission key or quantity in the output"; fi

# As server-report.yml runs it: the text of the script, on a host that has none of the files.
export REPORT_SCRIPT; REPORT_SCRIPT=$(base64 -w0 <"$ROOT/infra/scripts/server-report.sh")
remote=$(sed -n '/^          script: |$/,$p' "$ROOT/.github/workflows/server-report.yml" | sed 1d)
check "the workflow sends the script" "$(grep -c REPORT_SCRIPT <<<"$remote")" 1
check "the same counts the way the workflow runs it" "$(cd / && HAMSU_ROOT=/nonexistent bash -c "$remote" 2>&1)" "$out"

# 3. A report that would write is refused by the server, and a changed shape is not counted wrongly.
sql() { base64 -w0 <<<"$1"; }
refused "a report that writes" "quantity step report failed" env QUANTITY_STEP_REPORT="$(sql "INSERT INTO scheduled_job VALUES ('a','b','c')")" bash "$ROOT/infra/scripts/server-report.sh"
refused "a report with another shape" "unknown shape" env PARTIAL_TERMS_REPORT="$(sql "SELECT 1, 2, 3")" bash "$ROOT/infra/scripts/server-report.sh"
check "nothing changed" "$(state)" "$before"
exit "$FAIL"
