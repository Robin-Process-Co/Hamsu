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
echo "== mail and SMS: names and yes/no only"
echo "mail storage of the Panel: $(timeout 40 $C exec -T admin-panel node -e '
const e = process.env, t = (x) => (x ?? "").trim();
const proof = t(e.SMTP_SECURE_STORAGE_EVIDENCE), own = t(e.SMTP_SECURE_STORAGE_REVISION), live = t(e.HAMSU_DEPLOYED_REVISION) || t(e.GIT_COMMIT);
const parts = { switch: e.SMTP_SECURE_STORAGE_READY === "1", vault: t(e.SMTP_SECRET_BACKEND).toLowerCase() === "vault", address: t(e.VAULT_ADDR) !== "",
  evidence: /^https:\/\/github\.com\/Robin-Process-Co\/Hamsu\/(actions\/runs|issues)\/\d+(\/.*)?$/i.test(proof) || /^\/opt\/hamsu\/var\/smtp-readiness\/[A-Za-z0-9._-]+\.md$/.test(proof), revision: own !== "" && own === live };
console.log((Object.values(parts).every(Boolean) ? "ready" : "not ready") + "; " + Object.entries(parts).map(([k, v]) => k + " " + (v ? "yes" : "no")).join(", "));' </dev/null 2>/dev/null || echo unread)"
for s in identity-service notification-service; do
  echo "$s, SMTP password file readable and not empty: $(timeout 40 $C exec -T "$s" node -e 'console.log(require("fs").readFileSync(process.env.SMTP_PASSWORD_FILE, "utf8").trim() ? "yes" : "no")' </dev/null 2>/dev/null || echo no)"
done
echo "Magfa file: $(timeout 40 $C exec -T notification-service node -e '
const fs = require("fs"), f = process.env.MAGFA_SETTINGS_FILE;
const s = JSON.parse(fs.readFileSync(f, "utf8")), has = (k) => typeof s[k] === "string" && s[k] !== "";
console.log("rendered yes, " + ["domain", "username", "password"].map((k) => k + " " + (has(k) ? "set" : "empty")).join(", ") + ", mode " + (fs.statSync(f).mode & 0o777).toString(8) + ", switch " + (process.env.MAGFA_SMS_ENABLED === "true" ? "on" : "off"));' </dev/null 2>/dev/null || echo "rendered no")"
echo "vault-agent-notification: $(docker inspect -f '{{.State.Status}}' "$($C ps -q vault-agent-notification)"), Vault sealed: $(timeout 30 $C exec -T vault sh -c 'VAULT_ADDR=http://127.0.0.1:8200 vault status -format=json' </dev/null 2>/dev/null | python3 -c 'import json,sys; print("yes" if json.load(sys.stdin)["sealed"] else "no")' || echo unread)"
echo "== outwards, connection only, nothing sent"
reach() { timeout 40 $C exec -T notification-service node -e '
const [host, port] = process.argv.slice(1), t = Date.now(); let done = false;
const end = (w) => { if (!done) { done = true; console.log(w + " " + (Date.now() - t) + "ms"); process.exit(0); } };
const s = require("net").connect({ host, port: Number(port) }, () => { if (port !== "443") return end("yes"); const c = require("tls").connect({ socket: s, servername: host }, () => end("yes, certificate valid")); c.on("error", () => end("connected, TLS no")); });
s.setTimeout(8000, () => end("no")); s.on("error", () => end("no"));' "$1" "$2" </dev/null 2>/dev/null || echo unread; }
echo "sms.magfa.com 443: $(reach sms.magfa.com 443)"
for h in smtp.gmail.com smtp.office365.com; do echo "port 587 in general, $h: $(reach "$h" 587)"; done
echo "== queues: ready, unacknowledged, consumers, age of the oldest where the message names a time"
timeout 40 $C exec -T rabbitmq rabbitmqctl -q list_queues name messages_ready messages_unacknowledged consumers head_message_timestamp --no-table-headers </dev/null 2>/dev/null | sort | awk -v now="$(date +%s)" '{printf "%s %s %s %s %s\n",$1,$2,$3,$4,($5 ~ /^[0-9]+$/ ? int((now-$5)/3600) "h" : "-")}'
for q in opportunity.events competition.events contract.events; do echo "$q bindings: $(timeout 40 $C exec -T rabbitmq rabbitmqctl -q list_bindings destination_name routing_key --no-table-headers </dev/null 2>/dev/null | awk -v q="$q" '$1==q && $2!=q{printf "%s ",$2}')"; done
echo "== full image IDs"
for s in identity opportunity competition contract notification audit config; do docker inspect -f "$s-service {{.State.Status}} {{.Image}} {{index .Config.Labels \"org.opencontainers.image.revision\"}}" $($C ps -aq "$s-service") 2>&1 | head -1; done
echo "== names and registries"
d=$(mktemp -d); trap 'rm -rf "$d"' EXIT
cat >"$d/q.py" <<'P'
import socket,struct,sys,time
def ask(s,n,tcp):
    q=struct.pack(">HHHHHH",7,0x100,1,0,0,0)+b"".join(bytes([len(p)])+p.encode() for p in n.split("."))+b"\0\0\1\0\1"; t=time.time()
    try:
        if tcp:
            c=socket.create_connection((s,53),5); c.settimeout(5); c.sendall(struct.pack(">H",len(q))+q); r=c.recv(4096)[2:]
        else:
            u=socket.socket(socket.AF_INET,socket.SOCK_DGRAM); u.settimeout(5); u.sendto(q,(s,53)); r=u.recv(4096)
        o=len(q); ips=[]
        for _ in range(struct.unpack(">H",r[6:8])[0]):
            while r[o]&0xC0!=0xC0 and r[o]: o+=r[o]+1
            o+=2 if r[o]&0xC0==0xC0 else 1
            ty,_,_,l=struct.unpack(">HHIH",r[o:o+10]); o+=10
            if ty==1: ips.append(".".join(map(str,r[o:o+l])))
            o+=l
        return "rcode%d %s %dms"%(r[3]&15,",".join(sorted(ips)[:3]),(time.time()-t)*1000)
    except Exception as e: return type(e).__name__
s,mode=sys.argv[1:]
N="registry-1.docker.io auth.docker.io production.cloudflare.docker.com ghcr.io pkg-containers.githubusercontent.com github.com sms.magfa.com api.finnotech.ir smtp.gmail.com acme-v02.api.letsencrypt.org app-hamsu.com norvex407.site archive.ubuntu.com".split()
for n in N if mode=="udp" else N[:3]: print(s,mode,n,ask(s,n,mode=="tcp"))
P
for s in 185.51.200.1 178.22.122.101 1.1.1.1; do for m in udp tcp; do python3 "$d/q.py" $s $m >"$d/1$s$m" & done; done; wait; cat "$d"/1*
# One small public image by each way: the content has to match its digest.
hub() { local ip=$2 r=() tk h dg w; if [ "$ip" != direct ]; then for h in auth.docker.io registry-1.docker.io production.cloudflare.docker.com; do r+=(--resolve "$h:443:$ip"); done; fi
  tk="$(curl -s -m 20 "${r[@]}" 'https://auth.docker.io/token?service=registry.docker.io&scope=repository:library/alpine:pull' | sed -n 's/.*"token":"\([^"]*\)".*/\1/p')"
  curl -s -m 25 "${r[@]}" -H "Authorization: Bearer $tk" -H 'Accept: application/vnd.oci.image.index.v1+json' -o "$d/i$1" -w "$ip index %{http_code} verify=%{ssl_verify_result} %{time_total}s\n" https://registry-1.docker.io/v2/library/alpine/manifests/3.22
  dg="$(python3 -c 'import json,sys; print(next(m["digest"] for m in json.load(open(sys.argv[1]))["manifests"] if m["platform"]["architecture"]=="amd64"))' "$d/i$1" 2>/dev/null)"; [ -n "$dg" ] || { echo "$ip no index"; return; }
  curl -s -m 25 "${r[@]}" -H "Authorization: Bearer $tk" -H 'Accept: application/vnd.oci.image.manifest.v1+json' -o "$d/m$1" https://registry-1.docker.io/v2/library/alpine/manifests/$dg
  dg="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["layers"][0]["digest"])' "$d/m$1" 2>/dev/null)"; [ -n "$dg" ] || { echo "$ip no manifest"; return; }
  w="$(curl -sL -m 60 "${r[@]}" -H "Authorization: Bearer $tk" -o "$d/b$1" -w '%{http_code} %{size_download} bytes %{time_total}s verify=%{ssl_verify_result}' https://registry-1.docker.io/v2/library/alpine/blobs/$dg)"
  echo "$ip layer $w; digest $([ "sha256:$(sha256sum "$d/b$1" | cut -d' ' -f1)" = "$dg" ] && echo matches || echo DIFFERS)"; }
hub 1 direct >"$d/2a" & hub 2 178.63.117.92 >"$d/2b" & hub 3 195.201.206.225 >"$d/2c" & wait; cat "$d"/2?
for ip in direct 195.201.206.225 50.7.4.243; do o=(); [ $ip = direct ] || o=(--resolve "ghcr.io:443:$ip"); curl -s -o /dev/null -m 15 "${o[@]}" -w "$ip ghcr %{http_code} verify=%{ssl_verify_result} %{time_total}s\n" https://ghcr.io/v2/; done
echo "== network files"
stat -c '%n %F %a %U' /etc/resolv.conf /etc/netplan/*; grep -v '^#' /etc/resolv.conf
sed -E 's/(password|key).*/\1 hidden/I' /etc/netplan/*.yaml
echo "interfaces: $(grep -vhE '^\s*(#|$)' /etc/network/interfaces /etc/network/interfaces.d/* 2>/dev/null | head -8 | paste -sd';')"
systemctl is-active systemd-networkd networking systemd-resolved | paste -sd' '; networkctl list --no-legend | head -5
ip -4 route show default; echo "release lock free: $(flock -n /opt/hamsu/var/release-run.lock true && echo yes || echo no)"
echo "== baseline before any DNS change"
for n in keycloak keycloak-admin postgres redis rabbitmq vault kong; do echo "name $n from identity-service: $(timeout 20 $C exec -T identity-service node -e 'require("dns").promises.lookup(process.argv[1]).then(()=>console.log("yes"),(e)=>console.log(e.code))' "$n" </dev/null 2>/dev/null || echo unread)"; done
echo "registry-1 from a container: $(timeout 30 $C exec -T identity-service node -e 'const t=Date.now();fetch("https://registry-1.docker.io/v2/",{signal:AbortSignal.timeout(20000)}).then((r)=>console.log(r.status,Date.now()-t+"ms"),(e)=>console.log(e.name,Date.now()-t+"ms"))' </dev/null 2>/dev/null || echo unread)"
echo "keycloak realm inside: $(timeout 30 $C exec -T identity-service node -e 'fetch("http://keycloak:8080/realms/hamsu-main/.well-known/openid-configuration",{signal:AbortSignal.timeout(15000)}).then((r)=>console.log(r.status),(e)=>console.log(e.name))' </dev/null 2>/dev/null || echo unread)"
tk="$(curl -s -m 20 'https://auth.docker.io/token?service=registry.docker.io&scope=repository:library/redis:pull' | sed -n 's/.*"token":"\([^"]*\)".*/\1/p')"
echo "manifest of redis: token $([ -n "$tk" ] && echo yes || echo no), $(curl -s -o /dev/null -m 25 -H "Authorization: Bearer $tk" -H 'Accept: application/vnd.oci.image.index.v1+json' -w '%{http_code} tls %{time_appconnect} total %{time_total}' https://registry-1.docker.io/v2/library/redis/manifests/7.4.12-alpine)"
unset tk
echo "sites from here: $(for h in app-hamsu.com norvex407.site; do curl -s -o /dev/null -m 15 -w "$h %{http_code}  " "https://$h/"; done)"
echo "containers: $(docker ps -aq | wc -l), running: $(docker ps -q | wc -l)"
echo "== end"
