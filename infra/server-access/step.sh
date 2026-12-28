# Read-only: which identity-provider settings are missing. Field names and states only, no value, no provider request.
set -uo pipefail
export LC_ALL=C HAMSU_ROOT=/opt/hamsu
cd /opt/hamsu
date -u '+now %T'
C="$(bash infra/scripts/compose-files.sh)"
P='const s=require("@hamsu/shared");(async()=>{let r;try{r=await s.finnotechVaultClient().read(s.finnotechVaultPrefix()+"/config")}catch(e){console.log("store unreadable");return}
if(!r){console.log("store readable, nothing saved yet; missing: "+s.finnotechMissingFields(s.emptyFinnotechBundle(),false).join(","));return}
const b=s.parseFinnotechBundle(r.data);console.log("saved, missing: "+(s.finnotechMissingFields(b,!!b.accessToken).join(",")||"none"),"on: "+Object.keys(b.services).filter(k=>b.services[k]).join(","))})().then(()=>process.exit())'
echo "identity-service: $(timeout 20 $C exec -T identity-service node -e "$P" </dev/null 2>&1 | cut -c1-200 | tail -2)"
T='const t=require("tls");for(const h of ["api.finnotech.ir","sandboxapi.finnotech.ir"]){const c=t.connect({host:h,port:443,servername:h,timeout:8000},()=>{console.log(h,"tls ok",c.authorized);c.end()});c.on("error",e=>console.log(h,e.code));c.on("timeout",()=>{console.log(h,"timeout");c.destroy()})}'
for s in identity-service admin-panel; do echo "$s: $(timeout 25 $C exec -T $s node -e "$T" </dev/null 2>&1 | cut -c1-90 | tr '\n' ';')"; done
echo "admin files: $($C exec -T admin-panel sh -c 'test -s /vault/approle-finnotech/role_id && test -s /vault/approle-finnotech/secret_id && echo present || echo missing' </dev/null)"
echo "== end"
