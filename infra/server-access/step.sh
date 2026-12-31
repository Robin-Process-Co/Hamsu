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
echo "-- copies kept on this host"
B=var/backups
echo "pre-release copies: $(find $B -maxdepth 1 -type d -name 'predeploy-*' | wc -l), newest $(ls -1d $B/predeploy-* | tail -1 | xargs basename)"
N="$(ls -1d $B/predeploy-* | tail -1)"; echo "newest: files $(find "$N" -type f | wc -l), encrypted $(find "$N" -type f \( -name '*.enc' -o -name '*.gpg' \) | wc -l), empty $(find "$N" -type f -empty | wc -l), readable by others $(find "$N" -perm /077 | wc -l)"
for s in $(ls -1 $B | grep '^recovery-'); do echo "recovery entry: $s $(stat -c '%s bytes mode %a' "$B/$s")"; done
echo "-- uploaded files"
timeout 40 $C exec -T minio sh -c 'echo s3.bucket.list | weed shell -master=127.0.0.1:9333 2>/dev/null' </dev/null | grep -oE 'market-documents|identity-evidence|size:[0-9]+|chunk:[0-9]+' | xargs
for v in $(docker volume ls -q --filter name=hamsu-dev </dev/null); do case "$v" in *file*|*minio*|*seaweed*|*upload*|*document*) echo "volume $v $(du -sk "$(docker volume inspect -f '{{.Mountpoint}}' "$v" </dev/null)" 2>/dev/null | cut -f1) KiB";; esac; done
echo "-- way back"
for s in identity-service opportunity-service competition-service contract-service notification-service audit-service config-service frontend admin-panel; do
  i="$($C ps -q "$s" </dev/null 2>/dev/null | head -1)"; echo "$s runs $(docker inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$i" </dev/null | cut -c1-8)"; done
echo "untagged earlier images kept: $(docker images -q -f dangling=true </dev/null | wc -l)"
echo "earlier revisions of identity-service kept: $(docker images -q -f dangling=true </dev/null | head -400 | xargs -r docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}} {{json .Config.Cmd}}' 2>/dev/null | cut -c1-8 | grep -E '^[0-9a-f]{8}$' | sort | uniq -c | sort -rn | head -4 | xargs)"
df -Pk /opt/hamsu | awk 'NR>1{print "disk used "$5" free KiB "$4}'
echo "== end"
