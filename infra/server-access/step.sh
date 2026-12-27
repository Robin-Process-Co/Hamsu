# Behind the CDN again (proxy back on): which addresses it stores, and with what. A page with a counter on port 443 for about
# a minute, removed at the end or after five minutes. Prints verdicts only.
set -euo pipefail
export LC_ALL=C
D=$(mktemp -d /run/hamsu-probe.XXXXXX); W=$(openssl rand -hex 8)
finish() { systemctl stop hamsu-probe 2>/dev/null || true; rm -rf -- "${D:?}"; }
trap finish EXIT
[ -z "$(ss -Hltn 'sport = :80 or sport = :443')" ] || { echo "a port is in use"; exit 1; }
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=probe -keyout "$D/k" -out "$D/c" 2>/dev/null
cat >"$D/p.py" <<'P'
import http.server,ssl,sys,threading,itertools
d=sys.argv[1]; n=itertools.count(1)
class H(http.server.BaseHTTPRequestHandler):
    protocol_version="HTTP/1.1"
    def do_GET(s):
        b=("n%d"%next(n)).encode(); p=s.path
        s.send_response(404 if "/r404" in p else 302 if "/r302" in p else 200)
        if "/r302" in p: s.send_header("location","/elsewhere")
        s.send_header("content-type","application/json"); s.send_header("content-length",str(len(b)))
        s.send_header("cache-control","private, no-store")
        if "/cookie" in p: s.send_header("set-cookie","probe="+b.decode()+"; Path=/; Secure; HttpOnly")
        s.end_headers(); s.wfile.write(b)
    def log_message(s,*a): pass
t=http.server.ThreadingHTTPServer(("0.0.0.0",443),H)
c=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); c.load_cert_chain(d+"/c",d+"/k"); t.socket=c.wrap_socket(t.socket,server_side=True)
t.serve_forever()
P
systemd-run --quiet --unit=hamsu-probe -p RuntimeMaxSec=300 python3 -I "$D/p.py" "$D"; sleep 2
one() { # file number, host, path, further curl arguments
  local f="$D/r$1" i; shift; local h="$1" p="$2"; shift 2
  for i in 1 2 3 4 5; do curl -sS -m 12 -D "$f.h$i" -o "$f.b$i" "$@" "https://$h/$W$p" 2>/dev/null || echo failed >"$f.b$i"; done
  printf '%s %s %s: answers=%s/5 failed=%s hits=%s repeated-cookies=%s status=%s\n' "${h%%.*}" "$p" "$*" \
    "$(for i in 1 2 3 4 5; do cat "$f.b$i"; echo; done | sed '/^$/d' | sort -u | wc -l)" "$(grep -lx failed "$f".b* 2>/dev/null | wc -l)" \
    "$(cat "$f".h* 2>/dev/null | grep -ciE '^x-cache: *hit' || true)" \
    "$(cat "$f".h* 2>/dev/null | grep -iE '^set-cookie: probe=' | tr -d '\r' | sort | uniq -d | wc -l)" "$(head -1 "$f.h5" 2>/dev/null | tr -d '\r' | cut -d' ' -f2)"
}
paths=(/page /cookie /page.js /cookie.js /r404.js /r302.js "/page?x=.js" "/page?x=/a.js" "/cookie?x=.js" "/cookie?x=/a.js" "/page.js?x=1" "/page%2Ejs" "/page.js/" "/page;a.js" "/page%0Ax.js"
  /page.html /page.json /page.css /page.pdf /page.png /page.xml /page.txt /page.jar /page.webmanifest /page.JS /page.zzz /a.js/page)
k=0
for p in "${paths[@]}"; do k=$((k+1)); one $k app-hamsu.com "$p" >"$D/o$k" & [ $((k%9)) -ne 0 ] || wait; done
k=$((k+1)); one $k app-hamsu.com /cookie-sent.js -H 'Cookie: session=abc' >"$D/o$k" &
k=$((k+1)); one $k app-hamsu.com /bearer.js -H 'Authorization: Bearer abc' >"$D/o$k" &
for p in /page.js "/cookie?x=.js" /r404.js; do k=$((k+1)); one $k norvex407.site "$p" >"$D/o$k" & done
wait
for i in $(seq 1 $k); do cat "$D/o$i"; done
for h in app-hamsu.com norvex407.site; do
  printf 'plain http %s: %s\n' "${h%%.*}" "$(curl -s -m 12 -o /dev/null -w '%{http_code} to=%{redirect_url}' "http://$h/.well-known/acme-challenge/$W" || true)"
  curl -sS -m 12 -D - -o /dev/null "https://$h/$W/page.js" 2>/dev/null | tr -d '\r' | grep -iE '^(x-cache|cache-control|age|ar-|x-sid)' | cut -c1-90 | sed "s/^/${h%%.*} /" || true
done
echo "== end"
