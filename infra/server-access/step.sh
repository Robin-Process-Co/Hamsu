# Read-only look: how names are resolved here, and how another name server answers. Nothing is changed.
set -uo pipefail
export LC_ALL=C NEW=185.135.28.112
date -u '+now %F %T'
. /etc/os-release; echo "$PRETTY_NAME"
echo "releases running: $(pgrep -fc 'docker.*(compose|buildx).* (build|up|pull)( |$)')"
echo "== configuration"
ls -l /etc/resolv.conf; grep -v '^#' /etc/resolv.conf
for u in systemd-networkd systemd-resolved NetworkManager networking cloud-init ifup@eth0; do echo "$u: $(systemctl is-active $u) $(systemctl is-enabled $u 2>/dev/null)"; done
ls -l /etc/netplan /etc/network/interfaces /etc/network/interfaces.d /etc/systemd/resolved.conf.d /etc/systemd/network /etc/cloud/cloud.cfg.d 2>/dev/null
for f in /etc/netplan/*.y*ml /etc/network/interfaces /etc/network/interfaces.d/* /etc/systemd/resolved.conf; do [ -f "$f" ] && { echo "--- $f"; grep -v '^ *#' "$f" | grep -v '^$' | sed -E 's/(password|key|secret).*/\1 <hidden>/I'; }; done
resolvectl dns 2>&1 | head; ip -br link | awk '$1!~/^(veth|br-)/'; echo "default route: $(ip route show default | sed -E 's/via [^ ]+/via <gw>/')"
echo "daemon dns setting: $(grep -c '"dns"' /etc/docker/daemon.json 2>/dev/null)"; ls -l /etc/docker/daemon.json 2>&1
echo "live-restore: $(docker info -f '{{.LiveRestoreEnabled}}')"
echo "== answers per server"
export MAIL="$(sed -n 's/^SMTP_HOST=//p' /opt/hamsu/.env | tr -d '\042\047')"
python3 - <<'P'
import os, re, socket, struct, time, random
new=os.environ["NEW"]
now=[l.split()[1] for l in open("/etc/resolv.conf") if l.startswith("nameserver")]
def ask(server,name,kind=1,tcp=False):
    i=random.randrange(65536)
    q=struct.pack(">HHHHHH",i,0x100,1,0,0,0)+b"".join(bytes([len(p)])+p.encode() for p in name.split("."))+b"\0"+struct.pack(">HH",kind,1)
    t=time.time()
    try:
        if tcp:
            s=socket.create_connection((server,53),4); s.sendall(struct.pack(">H",len(q))+q); d=b""
            while len(d)<2 or len(d)<2+struct.unpack(">H",d[:2])[0]:
                c=s.recv(4096)
                if not c: break
                d+=c
            d=d[2:]
        else:
            s=socket.socket(socket.AF_INET6 if ":" in server else socket.AF_INET,socket.SOCK_DGRAM); s.settimeout(4); s.sendto(q,(server,53)); d=s.recv(4096)
    except Exception as e: return type(e).__name__,[],time.time()-t
    ms=time.time()-t; code=d[3]&15; n=struct.unpack(">H",d[6:8])[0]; p=12
    def skip(p):
        while True:
            l=d[p]
            if l==0: return p+1
            if l>=192: return p+2
            p+=l+1
    p=skip(p)+4; out=[]
    for _ in range(n):
        p=skip(p); k,_,ttl,l=struct.unpack(">HHIH",d[p:p+10]); p+=10
        if k==1: out.append(".".join(map(str,d[p:p+4])))
        p+=l
    return "rcode%d"%code,sorted(out),ms
names=["registry-1.docker.io","auth.docker.io","production.cloudfront.docker.com","docker-images-prod.6aa30f8b08e16409b46e0173d6de2f56.r2.cloudflarestorage.com","ghcr.io","pkg-containers.githubusercontent.com","github.com","registry.npmjs.org","archive.ubuntu.com","api.finnotech.ir","sms.magfa.com","app-hamsu.com","acme-v02.api.letsencrypt.org","norvex407.site","no-such-name.example.invalid"]+([os.environ["MAIL"]] if "." in os.environ.get("MAIL","") else [])
for s in now+[new]:
    for n in names:
        r,a,ms=ask(s,n); print("NEW" if s==new else s,"<mail relay>" if n==os.environ.get("MAIL") else n,r,len(a),",".join(a[:4]),"%dms"%(ms*1000))
print("NEW over tcp:",ask(new,"registry-1.docker.io",1,True)[0])
P
echo "== one real layer from Docker Hub (redis), 25 s at most, name by name server"
addr() { python3 - "$1" "$2" <<'P'
import socket,struct,sys
s,n=sys.argv[1:]; q=struct.pack(">HHHHHH",7,0x100,1,0,0,0)+b"".join(bytes([len(p)])+p.encode() for p in n.split("."))+b"\0\0\1\0\1"
u=socket.socket(socket.AF_INET,socket.SOCK_DGRAM); u.settimeout(4)
try:
    u.sendto(q,(s,53)); d=u.recv(4096); i=12
    def sk(i):
        while d[i]:
            if d[i]>=192: return i+2
            i+=d[i]+1
        return i+1
    i=sk(i)+4
    for _ in range(struct.unpack(">H",d[6:8])[0]):
        i=sk(i); k,_,_,l=struct.unpack(">HHIH",d[i:i+10]); i+=10
        if k==1: print(".".join(map(str,d[i:i+4]))); break
        i+=l
except Exception: pass
P
}
first="$(awk '/^nameserver/{print $2; exit}' /etc/resolv.conf)"
for round in 1 2 3; do for s in "$first" "$NEW"; do
  tag=$([ "$s" = "$NEW" ] && echo NEW || echo present)
  au="$(addr "$s" auth.docker.io)"; re="$(addr "$s" registry-1.docker.io)"
  [ -n "$au" ] && [ -n "$re" ] || { echo "$tag round $round: no address"; continue; }
  tk="$(curl -s -m 20 --resolve auth.docker.io:443:$au 'https://auth.docker.io/token?service=registry.docker.io&scope=repository:library/redis:pull' | sed -n 's/.*"token":"\([^"]*\)".*/\1/p')"
  h() { curl -s -m 25 --resolve registry-1.docker.io:443:$re -H "Authorization: Bearer $tk" -H 'Accept: application/vnd.oci.image.index.v1+json,application/vnd.oci.image.manifest.v1+json,application/vnd.docker.distribution.manifest.v2+json,application/vnd.docker.distribution.manifest.list.v2+json' "$@"; }
  t0=$(date +%s%N); m="$(h https://registry-1.docker.io/v2/library/redis/manifests/7.4.12-alpine)"
  d="$(python3 -c 'import json,sys
j=json.load(sys.stdin); print([x["digest"] for x in j["manifests"] if x["platform"]["architecture"]=="amd64"][0])' <<<"$m" 2>/dev/null)"
  l="$(h "https://registry-1.docker.io/v2/library/redis/manifests/$d" | python3 -c 'import json,sys
print(max(json.load(sys.stdin)["layers"],key=lambda x:x["size"])["digest"])' 2>/dev/null)"
  t1=$(( ($(date +%s%N)-t0)/1000000 ))
  loc="$(h -o /dev/null -w '%{redirect_url}' "https://registry-1.docker.io/v2/library/redis/blobs/$l")"
  host="$(sed -E 's#https://([^/]+)/.*#\1#' <<<"$loc")"; bl="$(addr "$s" "$host")"
  echo "$tag round $round: token $([ -n "$tk" ] && echo yes || echo no), two manifests ${t1}ms, layer $([ -n "$l" ] && echo found || echo no), from ${host:-none} $([ -n "$loc" ] && [ -n "$bl" ] && curl -s -m 25 -o /dev/null --resolve "$host:443:$bl" -w '%{http_code} %{size_download} bytes %{time_total}s %{speed_download} B/s' "$loc")"
done; done
echo "== containers"; docker ps -a --format '{{.Names}} {{.State}}' | awk '{c[$2]++} END{for(k in c)print k,c[k]}'
echo "== end"
