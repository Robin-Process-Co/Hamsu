# Read-only look: yes/no and counts only. No address, number, sender or secret is printed.
set -uo pipefail
export LC_ALL=C HAMSU_ROOT=/opt/hamsu
cd /opt/hamsu || exit 1
date -u '+now %F %T'
C="$(bash infra/scripts/compose-files.sh)"
q() { timeout 20 $C exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d '"$1"' -qAt -F " "' <<<"SET default_transaction_read_only = on; $2" 2>&1 | head -10 | cut -c1-160; }
export LOOK_ACC="$(q identity "SELECT email FROM user_account LIMIT 1")"
echo "accounts: $(q identity "SELECT count(*) FROM user_account")"
echo "no SMS for this account (the service's own rule): $(timeout 40 $C exec -T -e LOOK_ACC identity-service node -e '
const {registrationLimited,testMailboxes,mayRegister}=require("./dist/registration-limit.js");
console.log(registrationLimited()&&(!testMailboxes().length||mayRegister(process.env.LOOK_ACC))?"yes":"no")' </dev/null 2>/dev/null || echo unread)"
unset LOOK_ACC
echo "SMS providers: key, enabled, default, sender present"; q notification "SELECT provider_key, enabled, is_default, coalesce(sender,'') <> '' FROM sms_provider"
echo "mounted Vault files of notification-service: $(docker inspect -f '{{range .Mounts}}{{.Destination}} {{end}}' "$($C ps -q notification-service)")"
echo "non-empty file names there: $(timeout 30 $C exec -T notification-service sh -c 'for d in /run/*/; do for f in "$d"*; do [ -f "$f" ] && [ -s "$f" ] && echo "$f"; done; done' </dev/null 2>/dev/null | xargs)"
echo "== end"
