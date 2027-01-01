# Read-only look: one yes/no. No address, number or secret is printed.
set -uo pipefail
export LC_ALL=C HAMSU_ROOT=/opt/hamsu
cd /opt/hamsu || exit 1
date -u '+now %F %T'
C="$(bash infra/scripts/compose-files.sh)"
echo "the service sends this account no SMS: $(timeout 20 $C exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d identity -qAt' <<<"SET default_transaction_read_only = on; SELECT email FROM user_account LIMIT 1" 2>/dev/null | timeout 40 $C exec -T identity-service node -e '
const {registrationLimited,testMailboxes,mayRegister}=require("./dist/registration-limit.js");
const e=require("fs").readFileSync(0,"utf8").trim();
console.log(!e.includes("@")?"unread":registrationLimited()&&(!testMailboxes().length||mayRegister(e))?"yes":"no")' 2>/dev/null || echo unread)"
echo "the list entry has a tag of its own: $(sed -n 's/^REGISTRATION_TEST_MAILBOXES=//p' .env | grep -q '+' && echo yes || echo no)"
echo "== end"
