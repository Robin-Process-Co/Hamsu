# Sets the two name servers that the owner named, with a timer on the host that puts the old files back unless the
# next connection stops it. Nothing is changed when a check before it fails. No container is touched.
set -uo pipefail
export LC_ALL=C
A=185.51.200.1 Z=178.22.122.101
R=/etc/resolv.conf N=/etc/netplan/99-virt-eth0.yaml
date -u '+now %F %T'
cd /opt/hamsu || exit 1
stop() { echo "NOT CHANGED: $*"; echo "== end"; exit 0; }
exec 7>>/opt/hamsu/var/release-run.lock 8>>/opt/hamsu/var/backups/.recovery-set.lock
flock -n 7 && flock -n 8 || stop "a release or a recovery set runs"
systemctl is-active -q hamsu-dns-back.timer && stop "an earlier change is still open"
grep -qxF '        addresses: [1.1.1.1, 8.8.8.8, 4.2.2.4]' $N && [ "$(cat $R | grep -v '^#' | paste -sd, )" = "nameserver 1.1.1.1,nameserver 8.8.8.8,nameserver 4.2.2.4" ] || stop "the files are not as they were read"
C="$(bash infra/scripts/compose-files.sh)"
d=$(mktemp -d); trap 'rm -rf "$d"' EXIT
cat >"$d/q.py" <<'P'
import socket,struct,sys
def ask(s,n):
    q=struct.pack(">HHHHHH",7,0x100,1,0,0,0)+b"".join(bytes([len(p)])+p.encode() for p in n.split("."))+b"\0\0\1\0\1"
    u=socket.socket(socket.AF_INET,socket.SOCK_DGRAM); u.settimeout(5); u.sendto(q,(s,53)); r=u.recv(4096); o=len(q); ips=[]
    for _ in range(struct.unpack(">H",r[6:8])[0]):
        while r[o]&0xC0!=0xC0 and r[o]: o+=r[o]+1
        o+=2 if r[o]&0xC0==0xC0 else 1
        ty,_,_,l=struct.unpack(">HHIH",r[o:o+10]); o+=10
        if ty==1: ips.append(".".join(map(str,r[o:o+l])))
        o+=l
    return sorted(ips)
print(" ".join(ask(*sys.argv[1:])))
P
# One small public image; the content has to match its digest. $2: an address, or "system" for the host's own way.
hub() { local r=() h tk dg w; if [ "$2" != system ]; then for h in auth.docker.io registry-1.docker.io production.cloudflare.docker.com production.cloudfront.docker.com; do r+=(--resolve "$h:443:$2"); done; fi
  tk="$(curl -s -m 15 "${r[@]}" 'https://auth.docker.io/token?service=registry.docker.io&scope=repository:library/alpine:pull' | sed -n 's/.*"token":"\([^"]*\)".*/\1/p')"
  w="$(curl -s -m 20 "${r[@]}" -H "Authorization: Bearer $tk" -H 'Accept: application/vnd.oci.image.index.v1+json' -o "$d/i$1" -w '%{http_code} %{time_total}s' https://registry-1.docker.io/v2/library/alpine/manifests/3.22)"
  dg="$(python3 -c 'import json,sys; print(next(m["digest"] for m in json.load(open(sys.argv[1]))["manifests"] if m["platform"]["architecture"]=="amd64"))' "$d/i$1" 2>/dev/null)"
  curl -s -m 20 "${r[@]}" -H "Authorization: Bearer $tk" -H 'Accept: application/vnd.oci.image.manifest.v1+json' -o "$d/m$1" "https://registry-1.docker.io/v2/library/alpine/manifests/${dg:-none}"
  dg="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["layers"][0]["digest"])' "$d/m$1" 2>/dev/null)"
  echo "$2 index $w token $([ -n "$tk" ] && echo yes || echo no)"
  [ -n "$dg" ] || { echo "$2 hub BAD"; return; }
  w="$(curl -sL -m 30 "${r[@]}" -H "Authorization: Bearer $tk" -o "$d/b$1" -w '%{http_code} %{size_download} bytes %{time_total}s from %{remote_ip}' "https://registry-1.docker.io/v2/library/alpine/blobs/$dg")"
  echo "$2 layer $w"; [ "sha256:$(sha256sum "$d/b$1" 2>/dev/null | cut -d' ' -f1)" = "$dg" ] && echo "$2 hub GOOD" || echo "$2 hub BAD"; }
ghcr() { local r=() w; [ "$1" = system ] || r=(--resolve "ghcr.io:443:$1"); w="$(curl -s -o /dev/null -m 15 "${r[@]}" -w '%{http_code}' https://ghcr.io/v2/)"; echo "$1 ghcr $w $([ "$w" = 401 ] && echo GOOD || echo BAD)"; }
echo "broker flag stream_queue: $(timeout 40 $C exec -T rabbitmq rabbitmqctl -q eval 'rabbit_feature_flags:is_enabled(stream_queue).' </dev/null 2>/dev/null | tr -d '\r')"
echo "broker flags not enabled: $(timeout 40 $C exec -T rabbitmq rabbitmqctl -q list_feature_flags name state </dev/null 2>/dev/null | grep -c disabled)"
timeout 40 $C exec -T rabbitmq rabbitmqctl -q list_queues name type policy </dev/null 2>/dev/null
echo "broker policies: $(timeout 40 $C exec -T rabbitmq rabbitmqctl -q list_policies --no-table-headers </dev/null 2>/dev/null | grep -c .)"
echo "== before the change"
for s in $A $Z; do for n in registry-1.docker.io ghcr.io app-hamsu.com; do [ -n "$(python3 "$d/q.py" $s $n 2>/dev/null)" ] || stop "$s gives no answer for $n"; done; done
i=0; for ip in $(python3 "$d/q.py" $A registry-1.docker.io | tr " " "\n" | head -6); do i=$((i+1)); hub $i $ip >"$d/1$i" & done
for ip in $(python3 "$d/q.py" $A ghcr.io); do ghcr $ip >"$d/2$ip" & done; wait
cat "$d"/1? "$d"/2*
grep -q 'hub GOOD' "$d"/1? || stop "no way to the registry delivers the right content"
grep -q BAD "$d"/2* && stop "a way to the private registry does not work"
base() { echo "address $(ip -4 -br addr show eth0 | wc -l), default route $(ip -4 route show default | wc -l), bridges $(ip -br link show type bridge | grep -c ' UP '), running $(docker ps -q | wc -l)"; }
inside() { for n in "$@"; do timeout 20 $C exec -T identity-service node -e 'fetch(process.argv[1],{redirect:"manual",signal:AbortSignal.timeout(15000)}).then((r)=>console.log(process.argv[1],r.status),(e)=>console.log(process.argv[1],e.name))' "$n" </dev/null 2>/dev/null; done; }
names() { local c; for c in identity-service notification-service; do timeout 25 $C exec -T $c node -e '
const dns = require("dns").promises, net = require("net");
const reach = (h, p) => new Promise((ok) => { const s = net.connect({ host: h, port: p, timeout: 8000 }); s.on("connect", () => { s.destroy(); ok("yes"); }); for (const e of ["error", "timeout"]) s.on(e, () => { s.destroy(); ok("no"); }); });
(async () => {
  for (const n of ["postgres", "redis", "rabbitmq", "vault", "keycloak", "kong"]) console.log(process.argv[1], n, await dns.lookup(n).then(() => "yes", () => "no"));
  for (const [h, p] of [["sms.magfa.com", 443], ["smtp.gmail.com", 587], ["api.finnotech.ir", 443]]) console.log(process.argv[1], h, p, await reach(h, p));
})()' $c </dev/null 2>/dev/null; done; for c in $(docker ps --format '{{.Names}}' | grep -E 'edge' | sort); do echo "$c kong $(docker exec $c getent hosts kong >/dev/null 2>&1 && echo yes || echo no)"; done; }
base | tee "$d/base1"
names >"$d/names1"; cat "$d/names1"
echo "== the change"
B=/opt/hamsu/var/backups/dns-$(date -u +%Y%m%dT%H%M%SZ); (umask 077; mkdir "$B") && cp -p $R "$B/resolv.conf" && cp -p $N "$B/netplan.yaml" && cmp -s $R "$B/resolv.conf" && cmp -s $N "$B/netplan.yaml" || stop "the old files could not be kept"
cat >"$B/back.sh" <<X
#!/bin/bash
cp -p $B/resolv.conf $R; cp -p $B/netplan.yaml $N
netplan generate; systemctl restart systemd-networkd
date -u '+put back %F %T' >>$B/back.log
X
systemd-run --quiet --unit=hamsu-dns-back --on-active=12min --timer-property=AccuracySec=5s /bin/bash "$B/back.sh" && systemctl is-active -q hamsu-dns-back.timer || stop "the timer did not start"
echo "timer runs; old files in $B"
back() { echo "PUT BACK: $*"; /bin/bash "$B/back.sh"; systemctl stop hamsu-dns-back.timer; grep -v '^#' $R; base; echo "== end"; exit 0; }
sed -i "s/^        addresses: \[1\.1\.1\.1, 8\.8\.8\.8, 4\.2\.2\.4\]\$/        addresses: [$A, $Z]/" $N
printf 'nameserver %s\nnameserver %s\n' $A $Z >$R
netplan generate 2>"$d/np" || back "the network file is not valid"
systemctl restart systemd-networkd || back "the network service did not start"
timeout 40 /lib/systemd/systemd-networkd-wait-online -i eth0 || back "the interface did not come back"
echo "network restarted $(date -u +%T)"; grep -v '^#' $R; grep 'addresses: \[' $N
base | tee "$d/base2"; cmp -s "$d/base1" "$d/base2" || back "the network is not as before"
echo "== after the change"
hub 9 system >"$d/31" & ghcr system >"$d/32" &
for h in app-hamsu.com norvex407.site; do curl -s -o /dev/null -m 15 -w "$h %{http_code}\n" "https://$h/" >"$d/33$h" & done
inside http://keycloak:8080/realms/hamsu-main/.well-known/openid-configuration https://app-hamsu.com/ >"$d/34" &
for p in acme-v02.api.letsencrypt.org/directory api.github.com/ api.finnotech.ir/ sms.magfa.com/; do curl -s -o /dev/null -m 15 -w "$p %{http_code} verify=%{ssl_verify_result}\n" "https://$p" >"$d/35${p%%/*}" & done; wait
cat "$d"/3*
names >"$d/names2"; if cmp -s "$d/names1" "$d/names2"; then echo "names and providers from the containers: as before"; else sleep 5; names >"$d/names2"; cmp -s "$d/names1" "$d/names2" || { diff "$d/names1" "$d/names2"; back "the containers do not reach what they reached before"; }; fi
grep -q BAD "$d/32" && back "the private registry does not answer"
grep -q "hub GOOD" "$d/31" || back "the public registry does not deliver the right content"
echo "timer: $(systemctl is-active hamsu-dns-back.timer)"
echo "== end"
