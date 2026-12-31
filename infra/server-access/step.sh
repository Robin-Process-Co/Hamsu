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
echo "inquiries, attempts: $(q postgres identity "SELECT (SELECT count(*) FROM identity_inquiry_result), (SELECT count(*) FROM provider_call_attempt)")"
echo "cases: $(q postgres identity "SELECT case_kind, status, count(*) FROM verification_case GROUP BY 1,2 ORDER BY 1,2" | xargs)"
echo "policy versions: $(q postgres identity "SELECT count(*) FROM identity_policy_version")"
echo "-- identity provider and secret store"
echo "vault: $(timeout 10 docker exec hamsu-dev-vault-1 vault status 2>/dev/null </dev/null | grep -E '^(Sealed|Version) ' | xargs)"
for i in $(docker ps -q); do docker inspect -f '{{index .Config.Labels "com.docker.compose.service"}} {{.Config.Image}} {{.State.Status}}' "$i" </dev/null; done | grep -iE 'keycloak|vault |clam|malware' | sort | cut -c1-170
echo "containers $(docker ps -q | wc -l), unhealthy $(docker ps --filter health=unhealthy -q | wc -l), revision $(docker inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' hamsu-dev-identity-service-1 </dev/null | cut -c1-8)"
for f in var/backups/recovery-*.tar.gpg; do echo "set $(basename "$f") $(stat -c '%s mode %a' "$f") $(sha256sum "$f" | cut -c1-12)"; done
echo "-- shared secrets, the newest check (results only)"
R=var/backups/runtime-secrets.txt
awk '/^[0-9TZ:-]+ verify$/{b=""} {b=b $0 "\n"} END{printf "%s", b}' "$R" | awk 'NR==1{print} /=yes$/{y++} /=NO$/{print} !/=(yes|NO)$/ && NR>1{print} END{print "answers yes: " y+0}' | cut -c1-120 | head -30
echo "-- signatures: the official updater, smallest database, in a container that is removed afterwards"
IMG=clamav/clamav:1.5.5_base@sha256:ee425afd8686954aa1cb6588d92d38ede7b26323e8a1c16b4a9fa1d05032463a
docker image inspect "$IMG" >/dev/null 2>&1 </dev/null && echo "image was here" || { timeout 90 docker pull -q "$IMG" </dev/null >/dev/null 2>&1; echo "image fetched: exit $?"; }
timeout 90 docker run --rm --name hamsu-look-signatures --memory 512m --cap-drop ALL --security-opt no-new-privileges --user clamav --tmpfs /tmp:size=64m,mode=1777 --entrypoint sh "$IMG" -c 'mkdir /tmp/db; printf "DatabaseDirectory /tmp/db\nDatabaseMirror database.clamav.net\nMaxAttempts 1\nForeground yes\n" >/tmp/f.conf; freshclam --config-file=/tmp/f.conf --stdout --update-db=bytecode; echo "updater exit $?"; ls -l /tmp/db | tail -3' </dev/null 2>&1 | cut -c1-220 | head -30
echo "left: $(docker ps -aq --filter name=hamsu-look-signatures | wc -l)"
echo "== end"
