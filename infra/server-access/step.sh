# Read-only look: counts and states only. No value, person, text or secret; nothing is written, nothing is sent.
set -uo pipefail
export LC_ALL=C HAMSU_ROOT=/opt/hamsu
cd /opt/hamsu
date -u '+now %F %T'
C="$(bash infra/scripts/compose-files.sh)"
q() { timeout 20 $C exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d '"$1"' -qAt -F " "' <<<"SET default_transaction_read_only = on; $2" 2>&1 | head -40 | cut -c1-160; }
echo "revision $(docker inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' hamsu-dev-identity-service-1 </dev/null | cut -c1-8)"
echo "listed test accounts: ever $(q identity "SELECT count(*) FROM synthetic_test_account")"
echo "templates, all: $(q notification "SELECT count(*) FROM notification_template")"
echo "confirmation.code rows: $(q notification "SELECT count(*) FROM notification_template WHERE template_key = 'confirmation.code'")"
echo "confirmation.code by channel, language, status:"; q notification "SELECT channel, locale, status, count(*) FROM notification_template WHERE template_key = 'confirmation.code' GROUP BY 1,2,3 ORDER BY 1,2,3"
echo "templates by status:"; q notification "SELECT status, count(*) FROM notification_template GROUP BY 1 ORDER BY 1"
echo "result codes ever sent: $(q notification "SELECT count(*) FROM sms_access_code_send WHERE kind = 'result_confirmation'")"
echo "test number lines in the host file: $(grep -c '^RESULT_CONFIRMATION_TEST_MOBILE=' .env), with a value: $(grep -c '^RESULT_CONFIRMATION_TEST_MOBILE=.' .env)"
echo "== end"
