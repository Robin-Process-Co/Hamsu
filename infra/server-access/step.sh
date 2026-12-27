# Behind the CDN: whose address arrives, which server name, and what is stored. A page with a random word
# on ports 80 and 443 for about a minute, removed at the end or after five minutes. Prints verdicts only.
set -euo pipefail
export LC_ALL=C
D=$(mktemp -d /run/hamsu-probe.XXXXXX); W=$(openssl rand -hex 8)
finish() { systemctl stop hamsu-probe 2>/dev/null || true; rm -rf -- "${D:?}"; }
trap finish EXIT
[ -z "$(ss -Hltn 'sport = :80 or sport = :443')" ] || { echo "a port is in use"; exit 1; }
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=probe -keyout "$D/k" -out "$D/c" 2>/dev/null
cat >"$D/p.py" <<'P'
import http.server,json,ssl,sys,threading,itertools
d=sys.argv[1]; n=itertools.count(1)
RULES={"none":None,"smax":"s-maxage=120","private":"private, no-store","static":"public, max-age=120, immutable"}
class H(http.server.BaseHTTPRequestHandler):
    protocol_version="HTTP/1.1"
    def do_GET(s):
        i=next(n)
        sni=getattr(s.connection,"hamsu_sni",None)
        with open(d+"/log","a") as f: f.write(json.dumps([i,s.server.server_port,s.path,sni,[[k.lower(),v] for k,v in s.headers.items()]])+"\n")
        b=str(i).encode(); s.send_response(200); s.send_header("content-type","text/html"); s.send_header("content-length",str(len(b)))
        r=RULES.get(s.path.split("/")[2] if s.path.count("/")>2 else "none")
        if r: s.send_header("cache-control",r)
        s.end_headers(); s.wfile.write(b)
    def log_message(s,*a): pass
def named(sock,name,ctx): sock.hamsu_sni=name
a=http.server.ThreadingHTTPServer(("0.0.0.0",80),H); t=http.server.ThreadingHTTPServer(("0.0.0.0",443),H)
c=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); c.load_cert_chain(d+"/c",d+"/k"); c.sni_callback=named; t.socket=c.wrap_socket(t.socket,server_side=True)
threading.Thread(target=a.serve_forever,daemon=True).start(); t.serve_forever()
P
systemd-run --quiet --unit=hamsu-probe -p RuntimeMaxSec=300 python3 -I "$D/p.py" "$D"; sleep 2
g() { curl -sS -m 15 "$@" 2>/dev/null || echo failed; }
F=203.0.113.7
for h in app-hamsu.com norvex407.site; do for s in http https; do
  g -o /dev/null "$s://$h/$W/none/plain-$s"
  g -o /dev/null -H "X-Real-IP: $F" "$s://$h/$W/none/forged1-$s"
  g -o /dev/null -H "X-Real-IP: $F" -H "x-real-ip: 203.0.113.8" -H "X-Forwarded-For: $F" -H "AR-Real-IP: $F" -H "True-Client-IP: $F" "$s://$h/$W/none/forged2-$s"
  g -o /dev/null -H "X_Real_IP: $F" -H "X-Real-IP:$F, 203.0.113.9" "$s://$h/$W/none/forged3-$s"
done; done
echo "== stored by the CDN? the same page asked four times"
for h in app-hamsu.com norvex407.site; do for r in none smax private static; do
  for e in "" .js; do o=""; for i in 1 2 3 4; do o+="$(g "https://$h/$W/$r/page$e") "; done
  echo "$h $r$e: different answers=$(tr ' ' '\n' <<<"$o" | sed '/^$/d' | sort -u | wc -l) of 4 failed=$(grep -o failed <<<"$o" | wc -l) $(curl -sS -m 15 -D - -o /dev/null "https://$h/$W/$r/page$e" 2>/dev/null | grep -iE '^(x-cache|ar-cache|age|cache-control)' | tr -d '\r' | tr '\n' ' ')"; done
done; done
echo "== what arrived"
python3 -I - "$D/log" "$(curl -s -4 -m 10 https://www.arvancloud.ir/cdn-cgi/trace 2>/dev/null | sed -n 's/^ip=//p')" "$(ip -4 route get 1.1.1.1 | sed -n 's/.* src \([0-9.]*\).*/\1/p')" <<'P'
import json,sys
own={x for x in sys.argv[2:] if x}
for l in open(sys.argv[1]):
    i,port,path,sni,h=json.loads(l)
    if "/none/" not in path or "page" in path: continue
    host=[v for k,v in h if k=="host"]; real=[v for k,v in h if k=="x-real-ip"]
    say=["own" if v in own else "FORGED" if "203.0.113" in v else "other" for v in real]
    others=sorted({k for k,v in h if "203.0.113" in v})
    print(host[0] if host else "-",port,path.rsplit("/",1)[1],"x-real-ip:",say,"forged value also in:",others,"sni=host" if sni and host and sni==host[0] else "sni=none" if port==443 and not sni else "" if port==80 else "sni=other")
P
echo "== end"
