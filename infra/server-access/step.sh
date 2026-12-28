# Read-only look after a release. States, names and counts only: no setting value, address, person or secret.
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
timeout 30 docker exec "$(id notification-service)" node -e "$JS" MAGFA_SMS_ENABLED NOTIFICATION_ACCESS_CODE_SMS_ENABLED NOTIFICATION_EMAIL_ENABLED CONTACT_VERIFICATION_ENABLED CUSTOMER_SUPPORT_ENABLED </dev/null 2>&1 | cut -c1-120
timeout 30 docker exec "$(id identity-service)" node -e "$JS" ACCESS_CODE_SMS_ENABLED </dev/null 2>&1 | cut -c1-120
echo "-- SMS provider"
nt() { timeout 30 $C exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d notification -qAt -F " "' <<<"SET default_transaction_read_only = on; $1" 2>&1 | cut -c1-160; }
nt "SELECT provider_key, 'enabled', enabled, 'default', is_default, 'sender set', coalesce(sender, '') <> '' FROM sms_provider ORDER BY 1"
nt "SELECT 'would be sent', count(*) FILTER (WHERE status = 'pending' AND expires_at > now()), 'in progress', count(*) FILTER (WHERE status = 'sending') FROM notification_record WHERE channel = 'sms'"
nt "SELECT 'test messages', count(*) FROM sms_test_send"
JM='const fs=require("fs"),tls=require("tls");let s={};try{s=JSON.parse(fs.readFileSync("/run/vault-secrets/magfa.json","utf8"));console.log("provider file: readable")}catch(x){console.log("provider file: "+(x.code||"not JSON"))}
console.log("credentials complete: "+(["domain","username","password"].every(k=>typeof s[k]==="string"&&s[k])?"yes":"no"));
const c=tls.connect({host:"sms.magfa.com",port:443,servername:"sms.magfa.com"},()=>{console.log("provider reachable over TLS: yes");c.destroy()});c.setTimeout(10000,()=>{console.log("provider reachable: timeout");c.destroy()});c.on("error",x=>console.log("provider reachable: "+(x.code||"error")))'
timeout 30 docker exec "$(id notification-service)" node -e "$JM" </dev/null 2>&1 | cut -c1-120
echo "-- identity provider"
JF='require("@hamsu/shared").loadFinnotechRuntimeConfig().then(c=>{console.log("settings saved: "+(c?"yes":"no"));if(c)console.log("services on: "+(Object.keys(c.services).filter(k=>c.services[k]).join(",")||"none"))},x=>console.log("settings: "+(/^[A-Z_]{3,60}$/.test(x.message)?x.message:"error")))'
timeout 30 docker exec "$(id identity-service)" node -e "$JF" </dev/null 2>&1 | cut -c1-160
echo "== end"
