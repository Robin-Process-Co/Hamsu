# Read-only look: times, outcomes and codes only. No recipient, text or setting value; nothing is sent.
set -uo pipefail
export LC_ALL=C HAMSU_ROOT=/opt/hamsu
cd /opt/hamsu
date -u '+now %F %T'
C="$(bash infra/scripts/compose-files.sh)"
i="$($C ps -q notification-service </dev/null 2>/dev/null | head -1)"
docker inspect -f 'service {{.State.Status}} started={{.State.StartedAt}}' "$i" </dev/null
nt() { timeout 30 $C exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d notification -qAt -F " "' <<<"SET default_transaction_read_only = on; $1" 2>&1 | cut -c1-160; }
T="to_char(created_at AT TIME ZONE 'UTC', 'MM-DD HH24:MI:SS')"
nt "SELECT 'tests', count(*), 'accepted', count(*) FILTER (WHERE outcome = 'accepted') FROM sms_test_send"
nt "SELECT 'test', $T, provider_key, outcome, coalesce(error_code, '-'), coalesce(delivery_state, '-'), 'message id', provider_message_id IS NOT NULL FROM sms_test_send ORDER BY created_at DESC LIMIT 10"
nt "SELECT 'access codes', count(*), 'accepted', count(*) FILTER (WHERE outcome = 'accepted') FROM sms_access_code_send"
nt "SELECT 'access code', $T, outcome, coalesce(error_code, '-') FROM sms_access_code_send ORDER BY created_at DESC LIMIT 10"
nt "SELECT 'other sms', status, count(*) FROM notification_record WHERE channel = 'sms' GROUP BY status"
nt "SELECT 'provider', provider_key, 'enabled', enabled, 'default', is_default, 'sender set', coalesce(sender, '') <> '', 'changed', to_char(updated_at AT TIME ZONE 'UTC', 'MM-DD HH24:MI:SS') FROM sms_provider ORDER BY provider_key"
echo "codes in the service log since start: $($C logs --no-color notification-service </dev/null 2>&1 | grep -oE 'MAGFA_[A-Z0-9_]{1,30}' | grep -vE 'ENABLED|SETTINGS' | sort | uniq -c | xargs)"
echo "== end"
