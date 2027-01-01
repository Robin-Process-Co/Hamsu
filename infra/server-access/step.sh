# Read-only look: whether the running service has the list of test mailboxes of this host. Counts and yes/no only; no address is printed.
set -uo pipefail
export LC_ALL=C HAMSU_ROOT=/opt/hamsu
date -u '+now %F %T'
cd /opt/hamsu || exit 1
C="$(bash infra/scripts/compose-files.sh)"
echo "releases running: $(pgrep -fc 'docker.*(compose|buildx).* (build|up|pull)( |$)')"
host="$(sed -n 's/^REGISTRATION_TEST_MAILBOXES=//p' .env)"
count() { tr ',' '\n' <<<"$1" | grep -c '@'; }
echo "lines in the host file: $(grep -c '^REGISTRATION_TEST_MAILBOXES=' .env); entries: $(count "$host")"
mark="$(head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n')"
want="$(printf '%s%s' "$mark" "$host" | sha256sum | cut -d' ' -f1)"
seen="$(timeout 40 $C exec -T -e LOOK_MARK="$mark" identity-service node -e '
const { createHash } = require("crypto");
const { mayRegister, registrationLimited } = require("./dist/registration-limit.js");
const list = process.env.REGISTRATION_TEST_MAILBOXES ?? "";
const entries = list.split(",").map((x) => x.trim()).filter(Boolean);
const tagged = (x) => x.replace(/(\+[^@]*)?@/, "+look@");
console.log([createHash("sha256").update(process.env.LOOK_MARK + list).digest("hex"), entries.length, registrationLimited(),
  entries.length > 0 && entries.every((x) => mayRegister(x)), entries.filter((x) => !x.includes("+")).every((x) => mayRegister(tagged(x))),
  mayRegister("nobody@example.invalid"), mayRegister("nobody@example.invalid", { HAMSU_APP_ENV: "stage" })].join(" "));' </dev/null 2>/dev/null)"
read -r got entries limited all tags outside empty <<<"$seen"
echo "entries the service sees: ${entries:-unread}; same list as the host file: $([[ -n "${got:-}" && "$got" == "$want" ]] && echo yes || echo no)"
echo "registration limited here: ${limited:-unread}; every entry may register: ${all:-unread}; also with a tag: ${tags:-unread}"
echo "an address outside the list may register: ${outside:-unread}; with an empty list: ${empty:-unread}"
id="$($C ps -q identity-service)"
docker inspect -f 'identity-service revision {{index .Config.Labels "org.opencontainers.image.revision"}} image {{.Image}} started {{.State.StartedAt}}' "$id"
J='const {loadFinnotechRuntimeConfig,FINNOTECH_SERVICE_SCOPES:S}=require("@hamsu/shared"),y=b=>b?"yes":"no";
loadFinnotechRuntimeConfig().then(c=>{if(!c)return console.log("configuration usable: no");
console.log("configuration usable: yes, environment "+c.environment+", mode "+c.authMode+", client secret "+y(c.secret)+", stored token "+y(c.token)+", fallback "+y(c.clientCredentialsFallback));
if(c.token)console.log("stored token: expired "+(c.token.expiresAt==null?"unknown":y(c.token.expiresAt<Date.now()))+", names the inquiry scope "+(c.token.scopes?y(c.token.scopes.includes(S.identificationInquiry)):"unknown"));
for(const k of Object.keys(S))console.log("switch "+k+": "+(c.services[k]?"on":"off"));},e=>console.log("configuration: not readable "+String(e.message||"").slice(0,40)))'
timeout 40 $C exec -T identity-service node -e "$J" </dev/null 2>&1 | cut -c1-200
q() { timeout 20 $C exec -T "$1" sh -c 'psql -U "$POSTGRES_USER" -d '"$2"' -qAt -F " "' <<<"SET default_transaction_read_only = on; $3" 2>&1 | head -20 | cut -c1-160; }
echo "== what an identity check needs"
echo "published legal texts: $(q postgres identity "SELECT kind, count(*) FROM legal_text_version GROUP BY 1" | xargs); test texts: $(q postgres identity "SELECT count(*) FROM test_legal_text_version")"
echo "published consents: $(q postgres identity "SELECT count(*) FROM identity_consent_version"); undertaking versions: $(q postgres identity "SELECT count(*) FROM undertaking_version"); evidence policies: $(q postgres identity "SELECT count(*) FROM identity_policy_version")"
echo "provider checks recorded: $(q postgres identity "SELECT provider_operation, result, count(*) FROM verification_check WHERE provider_operation IS NOT NULL GROUP BY 1,2" | xargs)"
echo "inquiries, attempts: $(q postgres identity "SELECT (SELECT count(*) FROM identity_inquiry_result), (SELECT count(*) FROM provider_call_attempt)")"
echo "cases: $(q postgres identity "SELECT case_kind, status, count(*) FROM verification_case GROUP BY 1,2 ORDER BY 1,2" | xargs)"
echo "accounts: $(q postgres identity "SELECT account_category, status, registration_lifecycle, count(*) FROM user_account GROUP BY 1,2,3 ORDER BY 1,2,3" | xargs); ever listed as a test: $(q postgres identity "SELECT count(*) FROM synthetic_test_account")"
echo "last connection checks: $(q postgres-admin admin "SELECT scope, environment, credential_check, scope_entitled, coalesce(reason, '-'), checked_at::date FROM admin_finnotech_service_check ORDER BY checked_at DESC LIMIT 14")"
echo "switches: $(timeout 40 $C exec -T identity-service node -e 'const e=process.env;console.log(["SYNTHETIC_PARTICIPATION_ENABLED","ACCESS_CODE_SMS_ENABLED"].map(k=>k+" "+(e[k]??"absent")).join(", ")+", file scanner "+(e.CLAMAV_HOST?"set":"none"))' </dev/null 2>/dev/null || echo unread)"
echo "provider address reachable, nothing asked: $(timeout 40 $C exec -T identity-service node -e 'const c=require("tls").connect({host:"api.finnotech.ir",port:443,servername:"api.finnotech.ir"},()=>{console.log("yes, certificate valid");process.exit(0)});c.setTimeout(8000,()=>{console.log("no");process.exit(0)});c.on("error",()=>{console.log("no");process.exit(0)})' </dev/null 2>/dev/null || echo unread)"
echo "== the existing account, states only"
echo "mobile: $(q postgres identity "SELECT ownership_match_status, access_verified_at IS NOT NULL, manually_verified_at IS NOT NULL, count(*) FROM mobile_contact GROUP BY 1,2,3" | xargs)"
echo "has party: $(q postgres identity "SELECT trading_party_id IS NOT NULL, email_verified_at IS NOT NULL, count(*) FROM user_account GROUP BY 1,2" | xargs); national codes recorded: $(q postgres identity "SELECT count(*) FROM iranian_national_identity"); companies: $(q postgres identity "SELECT count(*) FROM organization")"
acc="$(q postgres identity "SELECT lower(email) FROM user_account LIMIT 1")"; n=0; IFS=, read -ra L <<<"$host"; for e in "${L[@]}"; do e="$(tr -d ' ' <<<"${e,,}")"; [ "${acc%@*}" != "" ] && [ "$(sed 's/+[^@]*@/@/' <<<"$acc")" = "$(sed 's/+[^@]*@/@/' <<<"$e")" ] && n=1; done; echo "account mailbox is on the test list: $([ $n = 1 ] && echo yes || echo no)"; unset acc L
echo "provider attempts: $(q postgres identity "SELECT count(*) FROM provider_call_attempt")"
echo "== SMS provider"
echo "provider columns: $(q postgres notification "SELECT string_agg(column_name, ',') FROM information_schema.columns WHERE table_name = 'sms_provider'")"
echo "published service configuration: $(q postgres config "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'")"
echo "sms files in notification-service, present and not empty: $(timeout 30 $C exec -T notification-service sh -c 'for f in /run/secrets/*; do [ -s "$f" ] && echo "$(basename "$f")"; done' </dev/null 2>/dev/null | xargs)"
echo "containers: $(docker ps -aq | wc -l), running: $(docker ps -q | wc -l)"
echo "== end"
