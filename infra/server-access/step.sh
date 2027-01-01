# Read-only look: counts, setting names and yes/no. No address, number or secret is printed.
set -uo pipefail
export LC_ALL=C HAMSU_ROOT=/opt/hamsu
cd /opt/hamsu || exit 1
date -u '+now %F %T'
C="$(bash infra/scripts/compose-files.sh)"
echo "revision: $(docker inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$($C ps -q identity-service)")"
timeout 40 $C exec -T identity-service node -e '
const { testMailboxes } = require("/app/services/identity-service/dist/registration-limit.js");
const l = testMailboxes(); console.log("valid entries: " + l.length + "; with a +tag: " + l.filter((x) => x.includes("+")).length); process.exit(0);' </dev/null 2>&1 | grep '^valid' | cut -c1-80
host="$(sed -n 's/^REGISTRATION_TEST_MAILBOXES=//p' .env)"
echo "host file has the same number of entries with a +tag: $(tr ',' '\n' <<<"$host" | grep -c '+.*@')"; unset host
q() { timeout 20 $C exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d '"$1"' -qAt -F " "' <<<"SET default_transaction_read_only = on; $2" 2>&1 | head -60 | cut -c1-160; }
echo "== published settings in opportunity: $(q opportunity "SELECT setting_key FROM config_local_read_model ORDER BY 1" | xargs)"
echo "== published settings in competition: $(q competition "SELECT setting_key FROM config_local_read_model ORDER BY 1" | xargs)"
echo "approvers: $(q opportunity "SELECT value::text FROM config_local_read_model WHERE setting_key = 'publishing.required_approver_count'")"
echo "start lead hours, daily limit, shortest minutes: $(q opportunity "SELECT setting_key, value::text FROM config_local_read_model WHERE setting_key IN ('publishing.min_start_lead_hours','publishing.daily_limit','policy.min_duration_minutes')" | xargs)"
echo "config versions published: $(q config "SELECT count(*) FROM published_config_version")"
echo "opportunity tables: $(q opportunity "SELECT string_agg(tablename, ' ' ORDER BY tablename) FROM pg_tables WHERE schemaname = 'public' AND (tablename LIKE '%catalog%' OR tablename LIKE '%product%')")"
for t in $(q opportunity "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND (tablename LIKE '%catalog%' OR tablename LIKE '%product%')"); do echo "rows in $t: $(q opportunity "SELECT count(*) FROM $t")"; done
echo "opportunities: $(q opportunity "SELECT count(*) FROM opportunity"); competitions: $(q competition "SELECT count(*) FROM competition_opportunity"); invoices: $(q competition "SELECT count(*) FROM invoice")"
echo "queues: $($C exec -T rabbitmq rabbitmqctl -q list_queues name messages consumers </dev/null 2>/dev/null | awk '$2+0>0 || $3+0==0' | xargs)"
echo "== end"
