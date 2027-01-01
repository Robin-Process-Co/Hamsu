# Read-only look: a count and yes/no. No address, number or secret is printed.
set -uo pipefail
export LC_ALL=C HAMSU_ROOT=/opt/hamsu
cd /opt/hamsu || exit 1
date -u '+now %F %T'
C="$(bash infra/scripts/compose-files.sh)"
echo "revision: $(docker inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$($C ps -q identity-service)")"
timeout 40 $C exec -T identity-service node -e '
const { mayRegister, registrationLimited, testMailboxes } = require("/app/services/identity-service/dist/registration-limit.js");
const { query } = require("/app/services/identity-service/dist/db.js");
(async () => {
  const { rows } = await query("SELECT email FROM user_account");
  console.log("registration limited: " + (registrationLimited() ? "yes" : "no"));
  console.log("valid entries of the list: " + testMailboxes().length);
  console.log("accounts: " + rows.length + "; matched by the list: " + rows.filter((r) => mayRegister(r.email)).length);
  const plain = (x) => x.trim().toLowerCase().replace(/\+[^@]*@/, "@");
  const listed = new Set((process.env.REGISTRATION_TEST_MAILBOXES ?? "").split(",").map(plain));
  console.log("matched when every +tag is ignored: " + rows.filter((r) => listed.has(plain(r.email))).length);
  for (const t of ["legal_text_version", "test_legal_text_version", "identity_consent_version", "undertaking_version", "identity_policy_version"])
    console.log("published in " + t + ": " + (await query("SELECT count(*)::int AS n FROM " + t)).rows[0].n);
  process.exit(0);
})().catch((e) => { console.log("not read: " + e.name); process.exit(0); });' </dev/null 2>&1 | grep -E '^(registration|valid|accounts|matched|published|not read)|Cannot find' | cut -c1-120
echo "== end"
