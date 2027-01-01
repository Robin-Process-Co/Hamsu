# Read-only: which way to a registry works from here. Nothing is changed.
set -uo pipefail
export LC_ALL=C
date -u '+now %F %T'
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

for s in 185.51.200.1 178.22.122.101; do for n in registry-1.docker.io auth.docker.io production.cloudflare.docker.com ghcr.io pkg-containers.githubusercontent.com acme-v02.api.letsencrypt.org; do a="$(timeout 8 python3 "$d/q.py" $s $n 2>/dev/null)"; echo "$s $n: ${a:-no answer}"; [ "$n" = registry-1.docker.io ] && echo "$a" >"$d/a$s"; [ "$n" = ghcr.io ] && echo "$a" >"$d/g$s"; [ "$n" = acme-v02.api.letsencrypt.org ] && echo "$a" >"$d/l$s"; done; done
i=0; for ip in $(cat "$d"/a* | tr ' ' '\n' | sort -u | head -6); do i=$((i+1)); hub $i $ip >"$d/3$i" & done
for ip in $(cat "$d"/g* | tr ' ' '\n' | sort -u | head -6); do ghcr $ip >"$d/4$ip" & done
for ip in $(cat "$d"/l* | tr ' ' '\n' | sort -u | head -2); do curl -s -o /dev/null -m 15 --resolve "acme-v02.api.letsencrypt.org:443:$ip" -w "$ip letsencrypt %{http_code} verify=%{ssl_verify_result}\n" https://acme-v02.api.letsencrypt.org/directory >"$d/5$ip" & done
# As a client would do it: each name goes to the addresses that the server itself gives for it.
real() { local s=$1 r=() h a tk c w dg
  for h in auth.docker.io registry-1.docker.io production.cloudflare.docker.com production.cloudfront.docker.com ghcr.io pkg-containers.githubusercontent.com app-hamsu.com norvex407.site acme-v02.api.letsencrypt.org; do a="$(timeout 8 python3 "$d/q.py" $s $h 2>/dev/null | tr ' ' ,)"; r+=(--resolve "$h:443:${a:-127.0.0.9}"); done
  tk="$(curl -s -m 15 "${r[@]}" 'https://auth.docker.io/token?service=registry.docker.io&scope=repository:library/node:pull' | sed -n 's/.*"token":"\([^"]*\)".*/\1/p')"
  for c in 26-alpine sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33; do w="$(curl -s -m 20 "${r[@]}" -H "Authorization: Bearer $tk" -H 'Accept: application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json' -o "$d/n$s" -w '%{http_code} %{time_total}s from %{remote_ip}' https://registry-1.docker.io/v2/library/node/manifests/$c)"; echo "$s node ${c:0:24} $w"; done
  [ "sha256:$(sha256sum "$d/n$s" | cut -d' ' -f1)" = sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 ] && echo "$s node digest GOOD" || echo "$s node digest BAD"
  tk="$(curl -s -m 15 "${r[@]}" 'https://ghcr.io/token?service=ghcr.io&scope=repository:robin-process-co/hamsu-vault:pull' | sed -n 's/.*"token":"\([^"]*\)".*/\1/p')"
  echo "$s ghcr sign-in without a name: token $([ -n "$tk" ] && echo yes || echo no), manifest $(curl -s -m 15 "${r[@]}" -H "Authorization: Bearer $tk" -H 'Accept: application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json' -o /dev/null -w '%{http_code}' https://ghcr.io/v2/robin-process-co/hamsu-vault/manifests/2.2.3)"
  for h in acme-v02.api.letsencrypt.org/directory app-hamsu.com/ norvex407.site/; do echo "$s $h $(curl -s -o /dev/null -m 15 "${r[@]}" -w '%{http_code} verify=%{ssl_verify_result}' https://$h)"; done; }
real 185.51.200.1 >"$d/61" & real 178.22.122.101 >"$d/62" &
wait; cat "$d"/3? "$d"/4* "$d"/5* "$d"/6?
grep -v '^#' /etc/resolv.conf
echo "== end"
