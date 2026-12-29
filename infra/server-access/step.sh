# One recovery set, ordered by the owner, then the usual look. States, names, sizes and counts only.
set -uo pipefail
export LC_ALL=C HAMSU_ROOT=/opt/hamsu
cd /opt/hamsu
echo "-- before"
date -u '+now %F %T'
want=9F7FED19871D3A0663C21875F332818981665073
ring="$(mktemp -d)"
have="$(gpg --batch --homedir "$ring" --with-colons --show-keys infra/recovery/public.asc 2>/dev/null | awk -F: '$1=="fpr"{print $10; exit}')"
rm -rf "${ring:?}"
sets="$(find var/backups -maxdepth 1 -name 'recovery-*.tar.gpg' | wc -l)"
paused="$(docker ps --filter status=paused -q | wc -l)"
echo "key as confirmed: $([ "$have" = "$want" ] && echo yes || echo no), sets: $sets, paused: $paused, release marker: $([ -e var/release-unfinished ] && echo yes || echo no)"
if [ "$have" = "$want" ] && [ "$sets" = 0 ] && [ "$paused" = 0 ] && [ ! -e var/release-unfinished ]; then
  echo "-- create"
  timeout -k 60 1080 bash infra/scripts/recovery-set.sh create </dev/null 2>&1 | cut -c1-400
  echo "exit code: ${PIPESTATUS[0]}"
  if [ "$(docker ps --filter status=paused -q | wc -l)" != 0 ]; then
    echo "something is still paused: resume"
    bash infra/scripts/recovery-set.sh resume </dev/null 2>&1 | cut -c1-400
  fi
else
  echo "not started"
fi
for _ in $(seq 1 24); do
  [ -z "$(docker ps --filter health=unhealthy -q)$(docker ps --filter health=starting -q)" ] && break
  sleep 5
done
echo "-- after"
date -u '+now %F %T'
echo "paused: $(docker ps --filter status=paused -q | wc -l), unhealthy: $(docker ps --filter health=unhealthy -q | wc -l), helpers left: $(docker ps -a --filter name=hamsu-recovery-helper -q | wc -l), work folders left: $(find var/backups -maxdepth 1 -type d -name '.recovery-set.??????' | wc -l)"
for f in $(find var/backups -maxdepth 1 -name 'recovery-*.tar.gpg'); do echo "set $(basename "$f") $(stat -c '%s bytes, mode %a, owner %U' "$f") sha256 $(sha256sum "$f" | cut -d' ' -f1)"; done
set -uo pipefail
export LC_ALL=C HAMSU_ROOT=/opt/hamsu
cd /opt/hamsu
date -u '+now %F %T'
C="$(bash infra/scripts/compose-files.sh)"
id() { $C ps -q "$1" 2>/dev/null | head -1; }
echo "-- services"
for s in frontend admin-panel identity-service opportunity-service competition-service contract-service notification-service audit-service config-service; do
  i="$(id "$s")"; [ -n "$i" ] || { echo "$s: not running"; continue; }
  docker inspect -f "$s: {{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}no-healthcheck{{end}} restarts={{.RestartCount}} revision={{index .Config.Labels \"org.opencontainers.image.revision\"}}" "$i"
done
echo "containers not running or unhealthy: $($C ps -a --format '{{.Service}} {{.State}} {{.Health}} {{.ExitCode}}' 2>/dev/null | awk '($2!="running" && $4!=0) || $3=="unhealthy"{print $1}' | xargs)"
echo "-- switches, as each process sees them"
JS='const fs=require("fs"),e=Object.fromEntries(fs.readFileSync("/proc/1/environ","utf8").split("\0").filter(Boolean).map(l=>[l.slice(0,l.indexOf("=")),l.slice(l.indexOf("=")+1)]));
for(const k of process.argv.slice(1))console.log(k+": "+(e[k]===undefined?"absent":e[k]==="true"?"on":e[k]==="false"?"off":"other"));'
timeout 30 docker exec "$(id notification-service)" node -e "$JS" MAGFA_SMS_ENABLED NOTIFICATION_ACCESS_CODE_SMS_ENABLED NOTIFICATION_EMAIL_ENABLED CONTACT_VERIFICATION_ENABLED CUSTOMER_SUPPORT_ENABLED TEMPLATE_PUBLICATION_ENABLED </dev/null 2>&1 | cut -c1-120
timeout 30 docker exec "$(id identity-service)" node -e "$JS" ACCESS_CODE_SMS_ENABLED </dev/null 2>&1 | cut -c1-120
echo "-- SMS provider"
nt() { timeout 30 $C exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d notification -qAt -F " "' <<<"SET default_transaction_read_only = on; $1" 2>&1 | cut -c1-160; }
nt "SELECT provider_key, 'enabled', enabled, 'default', is_default, 'sender set', coalesce(sender, '') <> '' FROM sms_provider ORDER BY 1"
nt "SELECT 'would be sent', count(*) FILTER (WHERE status = 'pending' AND expires_at > now()), 'in progress', count(*) FILTER (WHERE status = 'sending') FROM notification_record WHERE channel = 'sms'"
nt "SELECT 'active text', template_key, channel, locale, version FROM notification_template WHERE status = 'active'"
nt "SELECT 'test messages', count(*) FROM sms_test_send"
nt "SELECT 'test', to_char(created_at AT TIME ZONE 'UTC', 'MM-DD HH24:MI'), provider_key, outcome, coalesce(error_code, '-'), coalesce(delivery_state, '-') FROM sms_test_send ORDER BY created_at DESC LIMIT 4"
JM='const fs=require("fs"),tls=require("tls");let s={};try{s=JSON.parse(fs.readFileSync("/run/vault-secrets/magfa.json","utf8"));console.log("provider file: readable")}catch(x){console.log("provider file: "+(x.code||"not JSON"))}
console.log("credentials complete: "+(["domain","username","password"].every(k=>typeof s[k]==="string"&&s[k])?"yes":"no"));
const c=tls.connect({host:"sms.magfa.com",port:443,servername:"sms.magfa.com"},()=>{console.log("provider reachable over TLS: yes");c.destroy()});c.setTimeout(10000,()=>{console.log("provider reachable: timeout");c.destroy()});c.on("error",x=>console.log("provider reachable: "+(x.code||"error")))'
timeout 30 docker exec "$(id notification-service)" node -e "$JM" </dev/null 2>&1 | cut -c1-120
echo "-- service token for the access code: obtained once, the send route is not called"
JT='const fs=require("fs"),e=Object.fromEntries(fs.readFileSync("/proc/1/environ","utf8").split("\0").filter(Boolean).map(l=>[l.slice(0,l.indexOf("=")),l.slice(l.indexOf("=")+1)])),q=(n,b)=>console.log(n+": "+(b?"equal":"not equal"));
const {createServiceTokenSource}=require("@hamsu/shared");
createServiceTokenSource(()=>({tokenUrl:e.SERVICE_TOKEN_URL,clientId:e.SERVICE_CLIENT_ID,secretFile:e.SERVICE_CLIENT_SECRET_FILE})).get("hamsu-notification-sms").then(t=>{
console.log("token obtained: yes");const c=JSON.parse(Buffer.from(t.split(".")[1],"base64url").toString());
q("audience",[].concat(c.aud).includes("hamsu-notification-sms"));q("client",(c.azp||c.client_id)==="svc-identity-service");q("issuer",c.iss===e.SERVICE_TOKEN_URL.replace("/protocol/openid-connect/token",""));
},()=>console.log("token obtained: no"))'
timeout 30 docker exec "$(id identity-service)" node -e "$JT" </dev/null 2>&1 | cut -c1-120
nt "SELECT 'access codes sent so far', count(*) FROM sms_access_code_send"
echo "-- identity provider"
JF='require("@hamsu/shared").loadFinnotechRuntimeConfig().then(c=>{console.log("settings saved: "+(c?"yes":"no"));if(c)console.log("services on: "+(Object.keys(c.services).filter(k=>c.services[k]).join(",")||"none"))},x=>console.log("settings: "+(/^[A-Z_]{3,60}$/.test(x.message)?x.message:"error")))'
timeout 30 docker exec "$(id identity-service)" node -e "$JF" </dev/null 2>&1 | cut -c1-160
echo "-- backups on this host: name, size, files, oldest file age"
echo "release marker present: $([ -e var/release-unfinished ] && echo yes || echo no)"
for d in $(ls -d var/backups/predeploy-* 2>/dev/null | tail -6); do echo "$(basename "$d") $(du -sk "$d" | cut -f1) KiB, files $(find "$d" -type f | wc -l), empty $(find "$d" -type f -size 0 | wc -l), mode $(stat -c %a "$d")"; done
echo "all predeploy copies: $(ls -d var/backups/predeploy-* 2>/dev/null | wc -l), total $(du -sck var/backups 2>/dev/null | tail -1 | cut -f1) KiB"
[ -s infra/secrets/backup_passphrase ] && echo "passphrase file: present, mode $(stat -c %a infra/secrets/backup_passphrase)" || echo "passphrase file: missing"
echo "copies of Vault data or uploaded files by name: $(find var/backups -maxdepth 2 \( -iname '*vault*' -o -iname '*seaweed*' -o -iname '*files*' \) 2>/dev/null | wc -l)"
df -Pk /opt/hamsu /var/lib/docker 2>/dev/null | awk 'NR>1{print "disk "$6": used "$5", free "int($4/1048576)" GiB"}' | sort -u
echo "application images by revision:"
docker image ls -q --no-trunc | sort -u | xargs -r docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' 2>/dev/null | grep -E '^[0-9a-f]{40}$' | cut -c1-7 | sort | uniq -c
echo "migrations applied:"
for d in opportunity competition contract notification config; do echo "$d $(timeout 20 $C exec -T postgres sh -c "psql -U \"\$POSTGRES_USER\" -d $d -qAt -c \"SELECT max(version::int), count(*) FILTER (WHERE NOT success) FROM flyway_schema_history WHERE version IS NOT NULL\"" </dev/null 2>&1 | head -1 | cut -c1-80)"; done
db() { timeout 20 $C exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$0" -qAt -F " "' "$1" <<<"SET default_transaction_read_only = on; $2" 2>&1 | head -5 | cut -c1-160; }
echo "identity migrations: $(db identity "SELECT count(*) FROM schema_bootstrap") rows in schema_bootstrap"
echo "invoice issuance on: $(db competition "SELECT enabled FROM invoice_issuance_control"), invoices: $(db competition "SELECT count(*) FROM invoice"), obligations: $(db competition "SELECT count(*) FROM invoice_obligation")"
echo "undertaking versions: $(db identity "SELECT count(*) FROM undertaking_version"), requests: $(db identity "SELECT count(*) FROM undertaking_acceptance_request"), acceptances: $(db identity "SELECT count(*) FROM undertaking_acceptance")"
echo "recovery key file: $([ -s infra/recovery/public.asc ] && echo present || echo missing), private part: $(grep -c PRIVATE infra/recovery/public.asc), gpg on host: $(command -v gpg >/dev/null && echo yes || echo no), sets: $(find var/backups -maxdepth 1 -name 'recovery-*' | wc -l)"
echo "recovery lock held: $(flock -n var/backups/.recovery-set.lock true && echo no || echo yes)"
echo "== end"
