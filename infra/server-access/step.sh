# Read-only look at the mail path. States, names and error codes only: no setting value, address, person or secret.
set -uo pipefail
export LC_ALL=C HAMSU_ROOT=/opt/hamsu
cd /opt/hamsu
date -u '+now %F %T'
C="$(bash infra/scripts/compose-files.sh)"
id() { $C ps -q "$1" 2>/dev/null | head -1; }
for s in identity-service admin-panel vault vault-agent-identity vault-agent-admin; do
  i="$(id "$s")"; [ -n "$i" ] || { echo "$s: not running"; continue; }
  docker inspect -f "$s: {{.State.Status}} restarts={{.RestartCount}} started={{.State.StartedAt}}" "$i"
done
echo "-- attempts recorded"
main() { timeout 30 $C exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d identity -qAt -F " | "' <<<"SET default_transaction_read_only = on; $1" 2>&1 | cut -c1-200; }
main "SELECT table_name FROM information_schema.tables WHERE table_name LIKE '%email_delivery%'"
main "SELECT to_char(attempted_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS'), status, coalesce(error_code,'-') FROM registration_email_delivery_attempt ORDER BY attempted_at DESC LIMIT 10"
echo "-- mail events in the log"
docker logs -t "$(id identity-service)" 2>&1 | python3 -c '
import json,re,sys
n={}
for l in sys.stdin:
    t,_,m=l.partition(" ")
    try: d=json.loads(m)
    except Exception: continue
    e=str(d.get("event") or d.get("message") or d.get("msg") or "")
    if re.fullmatch(r"[a-z0-9_.]{1,60}",e) and re.search("smtp|mail",e):
        r=str(d.get("reason") or "-"); r=r if re.fullmatch(r"[A-Za-z0-9_.-]{1,40}",r) else "other"
        k=(e,r); c=n.setdefault(k,[0,""]); c[0]+=1; c[1]=t[:19]
for k,c in n.items(): print(k[0],k[1],"count",c[0],"last",c[1])
print("different mail events:",len(n))'
echo "-- identity-service, as its process sees it"
JS='const fs=require("fs"),e=process.env,y=b=>b?"yes":"no";
const pid1=(()=>{try{return Object.fromEntries(fs.readFileSync("/proc/1/environ","utf8").split("\0").filter(Boolean).map(l=>[l.slice(0,l.indexOf("=")),l.slice(l.indexOf("=")+1)]))}catch{return e}})();
for(const k of ["SMTP_HOST","SMTP_PORT","SMTP_USER","SMTP_FROM"])console.log(k+" set: "+y((pid1[k]||"").trim()));
console.log("backend is vault: "+y((pid1.SMTP_SECRET_BACKEND||"").toLowerCase()==="vault"));
let o={},p=pid1.SMTP_SETTINGS_PATH;
try{o=JSON.parse(fs.readFileSync(p,"utf8"));console.log("settings file: readable")}catch(x){console.log("settings file: "+(x.code||"not JSON"))}
for(const k of ["host","port","user","from"])console.log("settings file has "+k+": "+y(o&&o[k]));
let pw="";try{pw=fs.readFileSync(pid1.SMTP_PASSWORD_FILE,"utf8").trim();console.log("password file: readable, empty: "+y(!pw))}catch(x){console.log("password file: "+(x.code||"error"))}
console.log("password is a placeholder: "+y(["dev-synthetic-smtp-password-not-real","dev-smtp-change-me"].includes(pw)));
const h=(o.host||pid1.SMTP_HOST||"").trim(),q=Number(o.port||pid1.SMTP_PORT||587);
if(!h){console.log("mail server: none configured, no connection tried")}else{
const dns=require("dns").promises,net=require("net"),tls=require("tls");(async()=>{
try{await dns.lookup(h);console.log("name resolves: yes")}catch(x){console.log("name resolves: "+x.code);return}
const s=q===465?tls.connect({host:h,port:q,servername:h}):net.connect(q,h);s.setTimeout(15000);
s.on(q===465?"secureConnect":"connect",()=>console.log("connection: yes, port class "+([25,465,587,2525].includes(q)?q:"other")));
s.on("data",d=>{console.log("greeting code: "+String(d).slice(0,3).replace(/[^0-9]/g,"?"));s.destroy()});
s.on("timeout",()=>{console.log("timeout");s.destroy()});s.on("error",x=>console.log("connection error: "+(x.code||"other")))})()}'
timeout 40 docker exec "$(id identity-service)" node -e "$JS" </dev/null 2>&1 | cut -c1-160
echo "-- Vault and agent"
timeout 20 $C exec -T vault sh -c 'VAULT_ADDR=http://127.0.0.1:8200 vault status' </dev/null 2>&1 | grep -E '^(Initialized|Sealed)'
docker logs --since 72h "$(id vault-agent-identity)" 2>&1 | grep -oE 'rendered .* =>|permission denied|connection refused|Vault is sealed|waiting for AppRole|invalid (role or )?secret|error authenticating' | sed 's/rendered .*/rendered/' | sort | uniq -c
for f in role_id secret_id admin_role_id admin_secret_id identity_role_id identity_secret_id; do [ -s "var/vault/approle/$f" ] && echo "approle file $f: yes" || echo "approle file $f: no"; done
echo "-- Admin panel"
JA='const fs=require("fs"),e=Object.fromEntries(fs.readFileSync("/proc/1/environ","utf8").split("\0").filter(Boolean).map(l=>[l.slice(0,l.indexOf("=")),l.slice(l.indexOf("=")+1)])),y=b=>b?"yes":"no",t=k=>(e[k]||"").trim();
console.log("gate flag is 1: "+y(t("SMTP_SECURE_STORAGE_READY")==="1"));
console.log("backend is vault: "+y(t("SMTP_SECRET_BACKEND").toLowerCase()==="vault")+", Vault address set: "+y(t("VAULT_ADDR")));
console.log("evidence accepted form: "+y(/^\/opt\/hamsu\/var\/smtp-readiness\/[A-Za-z0-9._-]+\.md$/.test(t("SMTP_SECURE_STORAGE_EVIDENCE"))));
console.log("gate revision equals installed revision: "+y(t("SMTP_SECURE_STORAGE_REVISION")&&t("SMTP_SECURE_STORAGE_REVISION")===(t("HAMSU_DEPLOYED_REVISION")||t("GIT_COMMIT"))));
for(const k of ["VAULT_ADMIN_ROLE_ID_FILE","VAULT_ADMIN_SECRET_ID_FILE"]){let r;try{r=fs.readFileSync(e[k],"utf8").trim()?"readable":"empty"}catch(x){r=x.code}console.log(k+": "+r)}
const d=require("path").dirname(e.SMTP_SETTINGS_PATH||"/none/x");let w;try{fs.accessSync(d,fs.constants.W_OK);w="yes"}catch(x){w=x.code}console.log("may write the settings folder: "+w+", process user "+process.getuid());
fetch(t("VAULT_ADDR")+"/v1/sys/health").then(r=>console.log("Vault reachable, health status "+r.status)).catch(x=>console.log("Vault reachable: "+((x.cause&&x.cause.code)||"no")))'
timeout 30 docker exec "$(id admin-panel)" node -e "$JA" </dev/null 2>&1 | cut -c1-160
ls -ldn infra/runtime/smtp | awk '{print "settings folder on the host: "$1" owner "$3":"$4}'; echo "files in it: $(find infra/runtime/smtp -type f | wc -l)"
[ -s var/admin-recovery/first-super-admin.txt ] && echo "first sign-in file: still there" || echo "first sign-in file: gone"
adm() { timeout 30 $C exec -T postgres-admin sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -qAt -F " | "' <<<"SET default_transaction_read_only = on; $1" 2>&1 | cut -c1-200; }
adm "SELECT 'mail settings saved: ' || count(*) FROM admin_smtp_settings WHERE host <> ''"
adm "SELECT 'super admin recorded: ' || count(*) FROM admin_super_admin_singleton"
adm "SELECT 'panel actions: ' || action || ' ' || status || ' ' || count(*) || ' last ' || to_char(max(timestamp) AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI') FROM admin_panel_audit WHERE action ~ '^[a-z0-9_.]+$' GROUP BY action, status ORDER BY 1"
echo "== end"
