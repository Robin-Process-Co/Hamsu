# Read-only look after a release: states, names and answers only. No value, person or secret; nothing is written.
set -uo pipefail
export LC_ALL=C HAMSU_ROOT=/opt/hamsu
cd /opt/hamsu
date -u '+now %F %T'
C="$(bash infra/scripts/compose-files.sh)"
id() { $C ps -q "$1" </dev/null 2>/dev/null | head -1; }
echo "release marker present: $([ -e var/release-unfinished ] && echo yes || echo no)"
echo "-- services"
for s in frontend admin-panel identity-service opportunity-service competition-service contract-service notification-service audit-service config-service; do
  i="$(id "$s")"; [ -n "$i" ] || { echo "$s: not running"; continue; }
  docker inspect -f "$s {{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}no-healthcheck{{end}} restarts={{.RestartCount}} revision={{index .Config.Labels \"org.opencontainers.image.revision\"}}" "$i" </dev/null
done
for s in minio files vault-agent-files vault-agent-notification-client vault rabbitmq; do
  i="$(id "$s")"; [ -n "$i" ] || { echo "$s: not running"; continue; }
  docker inspect -f "$s {{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}no-healthcheck{{end}} restarts={{.RestartCount}} networks={{range \$k, \$v := .NetworkSettings.Networks}}{{\$k}} {{end}}published={{len .HostConfig.PortBindings}}" "$i" </dev/null
done
echo "not running or unhealthy: $($C ps -a --format '{{.Service}} {{.State}} {{.Health}} {{.ExitCode}}' </dev/null 2>/dev/null | awk '($2!="running" && $4!=0) || $3=="unhealthy"{print $1}' | xargs)"
echo "containers on the network of the store: $(docker network inspect -f '{{len .Containers}} internal={{.Internal}}' hamsu-dev_files-net </dev/null 2>&1 | cut -c1-80)"
echo "-- store"
timeout 40 $C exec -T minio sh -c 'echo s3.bucket.list | weed shell -master=127.0.0.1:9333 2>/dev/null' </dev/null | grep -oE 'market-documents|identity-evidence|size:[0-9]+|chunk:[0-9]+' | xargs
timeout 40 $C exec -T minio wget -q -O - http://127.0.0.1:9333/dir/status </dev/null 2>/dev/null | python3 -I -c '
import json, sys
t = json.load(sys.stdin)["Topology"]
print("volume slots: max", t.get("Max"), "free", t.get("Free"))
for l in t.get("Layouts") or t.get("layouts") or []:
    w = l.get("writables")
    print("layout", l.get("collection") or "(none)", "writable volumes", len(w) if isinstance(w, list) else w)' 2>&1 | tail -12 | cut -c1-160
JI='const fs=require("fs");console.log("identity secret file: "+(()=>{try{return fs.readFileSync("/run/document-files/secret_key","utf8").trim().length>=32?"present":"short"}catch(x){return x.code}})()+", link key: "+(fs.existsSync("/run/document-files/url_signing_key")?"there":"none"));
const {s3Storage}=require("@hamsu/shared"),s=(b,k)=>s3Storage({endpoint:"http://files:9000",bucket:b,accessKey:"identity-evidence",secretKey:k,region:"us-east-1"},8000),k=fs.readFileSync("/run/document-files/secret_key","utf8").trim(),key="look-"+"0".repeat(12);
(async()=>{for(const [n,p] of [["own bucket, object that is not there",s("identity-evidence",k)],["the same with a wrong secret",s("identity-evidence","wrong")],["bucket of the marketplace",s("market-documents",k)]])console.log(n+": "+await p.get(key).then(()=>"found",x=>String(x.message||"error").slice(0,80)));})()'
timeout 60 $C exec -T identity-service node -e "$JI" </dev/null 2>&1 | cut -c1-160
JO='const e=process.env,fs=require("fs"),out=(n,p)=>p.then(v=>console.log(n+": "+v),x=>console.log(n+": "+(x.cause&&x.cause.code||x.message||"error").slice(0,80)));
const door="http://files:9000",key="look-"+"0".repeat(12),get=(p,h)=>fetch(door+p,{headers:h||{},signal:AbortSignal.timeout(8000),redirect:"manual"}).then(async r=>{const b=await r.text();return r.status+" "+(b.includes("nginx")?"door":b.includes("<Error>")?"store":"other")});
(async()=>{for(const n of ["DOCUMENT_S3_SECRET_KEY_FILE","DOCUMENT_URL_SIGNING_KEY_FILE"])console.log(n+": "+(()=>{try{return fs.readFileSync(e[n],"utf8").trim().length>=32?"present":"short"}catch(x){return x.code}})());
console.log("scanner configured: "+(e.CLAMAV_HOST?"yes":"no"));
await out("unsigned read",get("/market-documents/"+key));
await out("with a query",get("/market-documents/"+key+"?x=1"));
await out("another bucket",get("/another/"+key));
await out("naming a source",get("/market-documents/"+key,{"x-amz-copy-source":"/market-documents/"+key}));
await out("the store by its own name",fetch("http://minio:8333/",{signal:AbortSignal.timeout(8000)}).then(r=>"reached "+r.status));
const {s3Storage}=require("@hamsu/shared"),s=k=>s3Storage({endpoint:e.DOCUMENT_S3_ENDPOINT,bucket:e.DOCUMENT_S3_BUCKET,accessKey:e.DOCUMENT_S3_ACCESS_KEY,secretKey:k,region:"us-east-1"},8000);
await out("signed read of an object that is not there",s(fs.readFileSync(e.DOCUMENT_S3_SECRET_KEY_FILE,"utf8").trim()).get(key).then(()=>"found"));
await out("the same with a wrong secret",s("wrong").get(key).then(()=>"found"));
})()'
timeout 60 $C exec -T opportunity-service node -e "$JO" </dev/null 2>&1 | cut -c1-160
echo "-- client of notification-service"
JN='const e=process.env,fs=require("fs"),{createServiceTokenSource}=require("@hamsu/shared");
(async()=>{console.log("own secret: "+(()=>{try{return fs.readFileSync(e.SERVICE_CLIENT_SECRET_FILE,"utf8").trim()?"present":"empty"}catch(x){return x.code||"no file named"}})());
console.log("market notices: "+(e.NOTIFICATION_MARKET_NOTICES_ENABLED==="false"?"off":e.NOTIFICATION_MARKET_NOTICES_ENABLED==="true"?"on":"other"));
const src=createServiceTokenSource(()=>({tokenUrl:e.SERVICE_TOKEN_URL,clientId:e.SERVICE_CLIENT_ID,secretFile:e.SERVICE_CLIENT_SECRET_FILE}));
const t=await src.get("hamsu-party-recipients-read").catch(()=>null);console.log("token: "+(t?"obtained":"not obtained"));
if(t){const c=JSON.parse(Buffer.from(t.split(".")[1],"base64url").toString());console.log("audience only the recipients read: "+([].concat(c.aud).join()==="hamsu-party-recipients-read"?"yes":"no"));
const at=p=>fetch("http://identity-service:3001/internal/identity/"+p+"/"+require("crypto").randomUUID(),{headers:{authorization:"Bearer "+t},signal:AbortSignal.timeout(8000)}).then(async r=>r.status+" "+(((await r.json().catch(()=>({}))).code)||"no code"),()=>"no answer");
console.log("recipients of a party that does not exist: "+await at("party-recipients"));console.log("the same token at the participation read: "+await at("participation-context"));}
for(const s of ["hamsu-config-read","hamsu-participation-read","hamsu-notification-sms","hamsu-fee-debt-read"]){const c=await src.get(s).then(x=>[].concat(JSON.parse(Buffer.from(x.split(".")[1],"base64url").toString()).aud||[]).includes(s)?"granted":"not granted",()=>"not granted");console.log("scope "+s+": "+c);}
})()'
timeout 60 $C exec -T notification-service node -e "$JN" </dev/null 2>&1 | cut -c1-160
echo "-- identity"
q() { timeout 20 $C exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d '"${D:-identity}"' -qAt -F " "' <<<"SET default_transaction_read_only = on; $1" 2>&1 | head -3 | cut -c1-160; }
echo "debt tables: $(q "SELECT count(*) FROM information_schema.tables WHERE table_name IN ('fee_debt', 'fee_debt_sync')"), debts: $(q "SELECT count(*) FROM fee_debt"), compared: $(q "SELECT count(compared_at) FROM fee_debt_sync")"
echo "applied identity migrations: $(q "SELECT count(*) FROM schema_bootstrap"), last comparison error: $(q "SELECT coalesce(last_error, 'none') FROM fee_debt_sync")"
echo "competition: last migration $(D=competition q "SELECT max(version::int) FROM flyway_schema_history WHERE success AND version IS NOT NULL"), debts $(D=competition q "SELECT count(*) FROM fee_debt")"
echo "recovery sets: $(find var/backups -maxdepth 1 -name 'recovery-*' | wc -l)"
df -Pk /opt/hamsu | awk 'NR>1{print "disk used "$5}'
echo "== end"
