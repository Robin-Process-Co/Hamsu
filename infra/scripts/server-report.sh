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

lock="$ROOT/var/release-run.lock"
if [[ -e "$lock" ]] && ! flock -n "$lock" true; then fail "a release runs; nothing was read"; fi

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

# Does the audit log hold the address of the person, or one of a network inside the host? Only the kind of
# the newest recorded address, and whether that record is from the last day.
address=$(ask "$ADMIN_PG" admin <<'SQL'
SELECT coalesce((
  SELECT CASE
      WHEN NOT pg_input_is_valid(a.address, 'inet') THEN 'unreadable'
      WHEN a.address::inet <<= ANY (ARRAY['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.0/8', '169.254.0.0/16',
        '100.64.0.0/10', '::1/128', 'fc00::/7', 'fe80::/10']::inet[]) THEN 'internal'
      ELSE 'public' END
    || CASE WHEN a.at > now() - interval '1 day' THEN '|yes' ELSE '|no' END
  FROM (SELECT regexp_replace(ip_address, '^::ffff:', '', 'i') AS address, "timestamp" AS at
        FROM admin_panel_audit WHERE ip_address IS NOT NULL ORDER BY "timestamp" DESC LIMIT 1) a), 'none|no')
SQL
) || fail "the audit log of the Admin Panel cannot be read"
[[ "$address" =~ ^(public|internal|unreadable|none)\|(yes|no)$ ]] || fail "the audit log of the Admin Panel cannot be read"
echo "report: admin_audit_address newest=${address%|*} last_day=${address#*|}"

rows=$(base64 -d <<<"$QUANTITY_STEP_REPORT" | ask "$MAIN_PG" opportunity) || fail "the quantity step report failed"
printf '%s' "${rows:+$rows$'\n'}" | summary quantity_step 10 6 || fail "the quantity step report has an unknown shape"
rows=$(base64 -d <<<"$PARTIAL_TERMS_REPORT" | ask "$MAIN_PG" competition) || fail "the partial terms report failed"
printf '%s' "${rows:+$rows$'\n'}" | summary partial_terms 9 6 active_offer_under_partial_terms || fail "the partial terms report has an unknown shape"
echo "report: PASS"
