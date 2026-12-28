# Read-only look: why a test message did not leave. States, codes and counts only: no setting value, number, address or secret.
set -uo pipefail
export LC_ALL=C HAMSU_ROOT=/opt/hamsu
cd /opt/hamsu
date -u '+now %F %T'
C="$(bash infra/scripts/compose-files.sh)"
id() { $C ps -q "$1" 2>/dev/null | head -1; }
for s in notification-service admin-panel vault vault-agent-notification; do
  i="$(id "$s")"; [ -n "$i" ] || { echo "$s: not running"; continue; }
  docker inspect -f "$s: {{.State.Status}} restarts={{.RestartCount}} started={{.State.StartedAt}} revision={{index .Config.Labels \"org.opencontainers.image.revision\"}}" "$i"
done
nt() { timeout 30 $C exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d notification -qAt -F " | "' <<<"SET default_transaction_read_only = on; $1" 2>&1 | cut -c1-180; }
echo "-- providers: key, enabled, default, sender set, sender digits only, last change"
nt "SELECT provider_key, enabled, is_default, coalesce(sender,'')<>'', coalesce(sender ~ '^\+?[0-9]{4,20}\$', false), to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS') FROM sms_provider ORDER BY 1"
echo "-- test messages: time, outcome, code, provider id present, delivery"
nt "SELECT to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS'), outcome, coalesce(error_code,'-'), provider_message_id IS NOT NULL, coalesce(delivery_state,'-') FROM sms_test_send ORDER BY created_at DESC LIMIT 10"
nt "SELECT 'sms records', status, count(*), coalesce(max(failure_code),'-') FROM notification_record WHERE channel='sms' GROUP BY status"
echo "-- settings of the process"
JS='const fs=require("fs"),e=Object.fromEntries(fs.readFileSync("/proc/1/environ","utf8").split("\0").filter(Boolean).map(l=>[l.slice(0,l.indexOf("=")),l.slice(l.indexOf("=")+1)]));
console.log("switch on: "+(e.MAGFA_SMS_ENABLED==="true"?"yes":"no"));let s={};
try{s=JSON.parse(fs.readFileSync(e.MAGFA_SETTINGS_FILE,"utf8"));console.log("file: readable, written "+fs.statSync(e.MAGFA_SETTINGS_FILE).mtime.toISOString())}catch(x){console.log("file: "+(x.code||"not JSON"))}
for(const k of ["domain","username","password"]){const v=s[k];console.log(k+": "+(typeof v!=="string"||!v?"missing":"present"+(v!==v.trim()?", with a space at the edge":"")+(/[^\x20-\x7e]/.test(v)?", with a non-Latin character":"")))}'
timeout 30 docker exec "$(id notification-service)" node -e "$JS" </dev/null 2>&1 | cut -c1-140
echo "-- log lines of notification-service that name magfa or sms: event and code only"
docker logs -t --since 12h "$(id notification-service)" 2>&1 | python3 -c '
import json,re,sys
n={}
for l in sys.stdin:
    t,_,m=l.partition(" ")
    if not re.search("magfa|sms",m,re.I): continue
    try: d=json.loads(m)
    except Exception: d={}
    f=[str(d.get(k,"")) for k in ("event","code","reason","status")]
    f=[x if re.fullmatch(r"[A-Za-z0-9_.-]{1,50}",x) else "-" for x in f]
    c=n.setdefault(tuple(f),[0,""]); c[0]+=1; c[1]=t[:19]
for k,c in n.items(): print(*k,"count",c[0],"last",c[1])
print("different lines:",len(n))'
echo "-- Panel requests on the edge: time, method, path, status"
edge="$($C ps -q | xargs -r docker inspect -f '{{.Name}} {{.Config.Image}}' | grep -iE 'edge' | head -1 | cut -d' ' -f1 | tr -d /)"
docker logs -t --since 12h "$edge" 2>/dev/null | python3 -c '
import re,sys
r=[]
for l in sys.stdin:
    m=re.search(r"\"(GET|POST|PUT|PATCH) (/api/communications/(?:magfa-credentials|service/[a-z-]*sms[a-z-]*(?:/[a-z0-9-]+){0,2}))[ ?][^\"]*\" (\d{3})",l)
    if not m or (m[1]=="GET" and "balance" not in m[2] and m[3]=="200"): continue
    r.append((l[:19],m[1],re.sub(r"[0-9a-f]{8}-[0-9a-f-]{27}","<id>",m[2]),m[3]))
for x in r[-30:]: print(*x)
print("lines:",len(r))'
echo "== end"
