# Read-only: which way to a registry works from here. Nothing is changed.
set -uo pipefail
export LC_ALL=C
date -u '+now %F %T'
cd /opt/hamsu || exit 1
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

curl -s -m 10 https://api.ipify.org >"$d/me"; echo "own address outside is the known one: $([ "$(cat "$d/me")" = "$(ip -4 -o addr show eth0 | awk '{print $4}' | cut -d/ -f1 | head -1)" ] && echo yes || echo no)"
for ip in 135.181.185.141 142.54.178.211; do for h in registry-1.docker.io ghcr.io; do
  (curl -v -s -o /dev/null -m 12 --resolve "$h:443:$ip" https://$h/v2/ 2>&1 | grep -E 'Connected|alert|reset|refused|error|closed|subject:|issuer:' | head -4 | sed "s/^/$ip $h /") >"$d/1$ip$h" & done
  (curl -s -m 12 -i --resolve "registry-1.docker.io:80:$ip" http://registry-1.docker.io/ 2>&1 | tr -d '\r' | head -c 700 | sed "s/^/$ip http: /"; echo) >"$d/2$ip" &
done; wait; cat "$d"/[12]*
for s in 178.22.122.100 185.51.200.2; do a="$(timeout 12 python3 "$d/q.py" $s registry-1.docker.io 2>/dev/null)"; g="$(timeout 12 python3 "$d/q.py" $s ghcr.io 2>/dev/null)"; echo "$s registry: ${a:-no answer}; ghcr: ${g:-no answer}"; echo "$a" >"$d/a$s"; echo "$g" >"$d/g$s"; done
i=0; for ip in $(cat "$d"/a* | tr ' ' '\n' | sort -u | head -8); do i=$((i+1)); hub $i $ip >"$d/3$i" & done
for ip in $(cat "$d"/g* | tr ' ' '\n' | sort -u | head -8); do ghcr $ip >"$d/4$ip" & done
hub 9 system >"$d/5" & ghcr system >"$d/6" & wait; cat "$d"/[3456]*
grep -v '^#' /etc/resolv.conf; echo "timer: $(systemctl is-active hamsu-dns-back.timer), kept folders: $(ls -d /opt/hamsu/var/backups/dns-* 2>/dev/null | wc -l)"
echo "== end"
