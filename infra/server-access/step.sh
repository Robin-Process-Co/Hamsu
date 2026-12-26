# Does the CDN reach this server, and what does it pass on? A page with a random word for a few minutes
# on ports 80 and 443, removed at the end or after ten minutes. Then what the server itself can reach.
set -euo pipefail
export LC_ALL=C
D=$(mktemp -d /run/hamsu-probe.XXXXXX); W=$(openssl rand -hex 16)
finish() { systemctl stop hamsu-probe 2>/dev/null || true; rm -rf -- "${D:?}"; }
trap finish EXIT
[ -z "$(ss -Hltn 'sport = :80 or sport = :443')" ] || { echo "a port is in use"; exit 1; }
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=probe -keyout "$D/k" -out "$D/c" 2>/dev/null
cat >"$D/p.py" <<'P'
import http.server,json,os,ssl,sys,threading
d,w=sys.argv[1:]
class H(http.server.BaseHTTPRequestHandler):
    protocol_version="HTTP/1.1"
    def go(s):
        n=int(s.headers.get("content-length") or 0); got=0
        while got<n:
            b=s.rfile.read(min(65536,n-got))
            if not b: break
            got+=len(b)
        with open(d+"/log","a") as f: f.write(json.dumps([s.server.server_port,s.command,s.path[:60],s.client_address[0],got,dict(s.headers)])+"\n")
        b=w.encode(); s.send_response(200); s.send_header("content-length",str(len(b))); s.send_header("cache-control","no-store"); s.end_headers()
        if s.command!="HEAD": s.wfile.write(b)
    do_GET=do_POST=do_HEAD=do_OPTIONS=go
    def log_message(s,*a): pass
a=http.server.ThreadingHTTPServer(("0.0.0.0",80),H); t=http.server.ThreadingHTTPServer(("0.0.0.0",443),H)
c=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); c.load_cert_chain(d+"/c",d+"/k"); t.socket=c.wrap_socket(t.socket,server_side=True)
threading.Thread(target=a.serve_forever,daemon=True).start(); t.serve_forever()
P
systemd-run --quiet --unit=hamsu-probe -p RuntimeMaxSec=600 python3 -I "$D/p.py" "$D" "$W"; sleep 3
echo "listening: $(ss -Hltn 'sport = :80 or sport = :443' | wc -l)"
ask() { local n="$1"; shift; local r; r=$(curl -sS -m 60 -o "$D/o" -w '%{http_code} %{redirect_url}' "$@" 2>&1) || true
  echo "$n: $(tr '\n' ' ' <<<"$r" | cut -c1-150) $([ "$(cat "$D/o" 2>/dev/null)" = "$W" ] && echo "this server answered"; rm -f "$D/o")"; }
head -c 6000000 /dev/zero >"$D/b6"; head -c 11000000 /dev/zero >"$D/b11"
for h in app-hamsu.com norvex407.site; do
  ask "$h http" "http://$h/probe-$h"; ask "$h https" "https://$h/probe-$h"
  ask "$h acme path" "http://$h/.well-known/acme-challenge/probe"
done
ask "forged client address" -H 'X-Forwarded-For: 203.0.113.7' -H 'X-Real-IP: 203.0.113.7' http://app-hamsu.com/probe-forged
ask "6 MB upload" --data-binary "@$D/b6" -H 'content-type: application/octet-stream' https://app-hamsu.com/probe-6
ask "11 MB upload" --data-binary "@$D/b11" -H 'content-type: application/octet-stream' https://app-hamsu.com/probe-11
ask "origin header" -H 'Origin: https://app-hamsu.com' https://app-hamsu.com/probe-origin
echo "== requests that arrived"; cut -c1-900 "$D/log" 2>/dev/null || echo none
echo "== address ranges of the CDN"; curl -sS -m 20 https://www.arvancloud.ir/en/ips.txt 2>&1 | head -40 | cut -c1-60
echo "== reached from here, no credentials"
out() { local r; r=$(curl -sS -m 30 -o "$D/o" -w '%{http_code}' "${@:2}" 2>&1) || true; echo "$1: $(tr '\n' ' ' <<<"$r" | cut -c1-120) $(head -c 260 "$D/o" 2>/dev/null | tr '\n' ' ')"; rm -f "$D/o"; }
out "finnotech production" https://api.finnotech.ir/
out "finnotech token path" -X POST -H 'content-type: application/json' -d '{}' https://api.finnotech.ir/dev/v2/oauth2/token
out "finnotech sandbox" https://sandboxapi.finnotech.ir/
out "lets encrypt" https://acme-v02.api.letsencrypt.org/directory
out "github images" https://ghcr.io/v2/
echo "== end"
