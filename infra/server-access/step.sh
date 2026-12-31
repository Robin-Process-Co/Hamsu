# Read-only look at whether a service is configured: yes/no answers and counts only. No value, person or secret; nothing is written, no provider is called.
set -uo pipefail
export LC_ALL=C HAMSU_ROOT=/opt/hamsu
cd /opt/hamsu
date -u '+now %F %T'
C="$(bash infra/scripts/compose-files.sh)"
J='const {loadFinnotechRuntimeConfig,FINNOTECH_SERVICE_SCOPES:S}=require("@hamsu/shared"),y=b=>b?"yes":"no";
loadFinnotechRuntimeConfig().then(c=>{if(!c)return console.log("configuration usable: no");
console.log("configuration usable: yes, environment "+c.environment+", mode "+c.authMode+", client secret "+y(c.secret)+", stored token "+y(c.token)+", fallback "+y(c.clientCredentialsFallback));
if(c.token)console.log("stored token: expired "+(c.token.expiresAt==null?"unknown":y(c.token.expiresAt<Date.now()))+", names the inquiry scope "+(c.token.scopes?y(c.token.scopes.includes(S.identificationInquiry)):"unknown"));
for(const k of Object.keys(S))console.log("switch "+k+": "+(c.services[k]?"on":"off"));},e=>console.log("configuration: not readable "+String(e.message||"").slice(0,40)))'
timeout 40 $C exec -T identity-service node -e "$J" </dev/null 2>&1 | cut -c1-200
q() { timeout 20 $C exec -T "$1" sh -c 'psql -U "$POSTGRES_USER" -d '"$2"' -qAt -F " "' <<<"SET default_transaction_read_only = on; $3" 2>&1 | head -20 | cut -c1-160; }
echo "published legal texts: $(q postgres identity "SELECT kind, count(*) FROM legal_text_version GROUP BY 1" | xargs)"
echo "published consents: $(q postgres identity "SELECT count(*) FROM identity_consent_version")"
echo "provider checks recorded: $(q postgres identity "SELECT provider_operation, result, count(*) FROM verification_check WHERE provider_operation IS NOT NULL GROUP BY 1,2" | xargs)"
A=postgres-admin
[ -n "$A" ] && for d in admin; do echo "$d: $(q "$A" "$d" "SELECT scope, environment, credential_check, scope_entitled, coalesce(reason, '-'), checked_at::date FROM admin_finnotech_service_check ORDER BY checked_at DESC LIMIT 14")"; done
echo "== end"
