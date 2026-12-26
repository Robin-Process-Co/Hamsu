#!/usr/bin/env bash
# Counts that are needed before a release or a new rule version. Authorized Linux host or CI; read-only:
# every session is set to read-only before its query, and nothing is written on the host.
#
# The output goes to a public log. It holds counts and the names of states and findings, never an
# identifier, an account, a permission key or a quantity. A query that fails ends the run with FAIL.
# server-report.yml sends this file and the two reports over the connection, so it does not depend on
# what the last release left on the host. Overridable for tests: HAMSU_ROOT, COMPOSE, MAIN_PG, ADMIN_PG.
set -euo pipefail

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
COMPOSE="${COMPOSE:-docker compose -f $ROOT/docker-compose.dev.yml -f $ROOT/docker-compose.vault.yml}"
MAIN_PG="${MAIN_PG:-$COMPOSE exec -T postgres psql -U hamsu}"
ADMIN_PG="${ADMIN_PG:-$COMPOSE exec -T postgres-admin psql -U hamsu_admin}"
: "${QUANTITY_STEP_REPORT:?base64 of quantity-step-report.sql}" "${PARTIAL_TERMS_REPORT:?base64 of partial-terms-offers-report.sql}"

fail() { echo "report: FAIL - $*"; exit 1; }

# Arguments: command that runs psql, database. The query comes from standard input.
ask() { $1 -d "$2" -X -q -v ON_ERROR_STOP=1 -At -F '|' -c 'SET default_transaction_read_only = on' -f - 2>/dev/null; }

# Rows of a report -> one line per state and finding. Arguments: name, columns of the first list, of the
# second. The state is the second column of both; the finding is the last one, or the given word.
summary() {
  awk -F '|' -v name="$1" -v first="$2" -v second="$3" -v word="${4:-}" '
    NF == first { n["list=1 state=\"" $2 "\" finding=" (word == "" ? $NF : word)]++; next }
    NF == second { n["list=2 state=\"" $2 "\" finding=" $NF]++; next }
    { bad = 1 }
    END { if (bad) exit 1
          total = 0
          for (k in n) { total += n[k]; print "report: " name " " k " count=" n[k] | "sort" }
          close("sort")
          print "report: " name " rows=" total }'
}

grants=$(ask "$ADMIN_PG" admin <<<"SELECT count(*), count(DISTINCT grantee_keycloak_user_id) FROM admin_permission_grant WHERE revoked_at IS NULL") \
  || fail "the grants of the Admin Panel cannot be read"
[[ "$grants" =~ ^[0-9]+\|[0-9]+$ ]] || fail "the grants of the Admin Panel cannot be read"
echo "report: admin_grants active=${grants%|*} accounts=${grants#*|}"

rows=$(base64 -d <<<"$QUANTITY_STEP_REPORT" | ask "$MAIN_PG" opportunity) || fail "the quantity step report failed"
printf '%s' "${rows:+$rows$'\n'}" | summary quantity_step 10 6 || fail "the quantity step report has an unknown shape"
rows=$(base64 -d <<<"$PARTIAL_TERMS_REPORT" | ask "$MAIN_PG" competition) || fail "the partial terms report failed"
printf '%s' "${rows:+$rows$'\n'}" | summary partial_terms 9 6 active_offer_under_partial_terms || fail "the partial terms report has an unknown shape"
echo "report: PASS"
