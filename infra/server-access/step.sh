# Read-only look at the proxy records of a time window: times, states and counts only. No address, person, query or value; nothing is written.
set -uo pipefail
export LC_ALL=C HAMSU_ROOT=/opt/hamsu
cd /opt/hamsu
date -u '+now %F %T'
C="$(bash infra/scripts/compose-files.sh)"
id() { $C ps -q "$1" </dev/null 2>/dev/null | head -1; }
SINCE=2026-12-31T06:30:00Z
echo "-- containers"
for s in edge-proxy frontend kong keycloak; do
  i="$(id "$s")"; [ -n "$i" ] || { echo "$s: not running"; continue; }
  docker inspect -f "$s {{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}no-healthcheck{{end}} created={{.Created}} started={{.State.StartedAt}} restarts={{.RestartCount}} oom={{.State.OOMKilled}} log={{.HostConfig.LogConfig.Type}}" "$i" </dev/null
done
E="$(id edge-proxy)"; F="$(id frontend)"
L="$(mktemp)"; trap 'rm -f "$L"' EXIT
docker logs --timestamps --since "$SINCE" "$E" </dev/null >"$L" 2>&1
echo "proxy lines since $SINCE: $(wc -l <"$L"), first $(head -1 "$L" | cut -c1-20)"
python3 -I - "$L" <<'PY'
import collections, re, sys
ip = re.compile(r'\b\d{1,3}(?:\.\d{1,3}){3}\b|\b[0-9a-fA-F]{0,4}(?::[0-9a-fA-F]{0,4}){3,}\b')
acc = re.compile(r'^(\S+) .*?"([A-Z]+) (\S+) HTTP/[\d.]+" (\d{3}) (\d+)')
fav, bad, minutes, kinds = [], [], collections.Counter(), collections.Counter()
for line in open(sys.argv[1], errors='replace'):
    m = acc.match(line)
    if m and '[error]' not in line:
        t, method, path, code, size = m.groups(); path = path.split('?')[0]
        if path == '/favicon.ico': fav.append((t[:23], method, code, size))
        if code in ('499', '500', '502', '503', '504'):
            seg = '/' + '/'.join(path.strip('/').split('/')[:2])
            bad.append((t[:23], method, seg[:50] if re.fullmatch(r'[/\w.\-]*', seg) else '(other)', code))
        continue
    e = re.search(r'\[(error|crit|alert|emerg|warn)\] \S+ (?:\*\d+ )?(.*)', line)
    if e:
        msg = e.group(2).split(', client:')[0]
        r = re.search(r'request: "[A-Z]+ ([^ ?"]+)', line); u = re.search(r'upstream: "https?://[^:/"]+(:\d+)?', line)
        kinds[(e.group(1), ip.sub('<ip>', msg)[:110])] += 1
        if r and ('favicon' in r.group(1) or 'timed out' in msg):
            print('error line', line[:23], ip.sub('<ip>', msg)[:120], 'path', '/'.join(r.group(1).split('/')[:3])[:40], 'upstream port', u.group(1) if u else '-')
print('favicon requests', len(fav), dict(collections.Counter(x[2] for x in fav)))
for x in fav:
    if x[2] not in ('200', '304', '301'): print('favicon not ok', *x)
print('favicon first/last', fav[:1], fav[-1:])
print('5xx/499 total', len(bad), dict(collections.Counter(x[3] for x in bad)))
for x in bad:
    if x[3] == '504': print('504', *x)
for k, v in sorted(collections.Counter((x[0][:16], x[3], x[2]) for x in bad).items())[-40:]: print('minute', *k, v)
for k, v in kinds.most_common(15): print('kind', *k, v)
PY
echo "-- frontend"
docker logs --timestamps --since "$SINCE" "$F" </dev/null 2>&1 | grep -ciE 'error|timeout|ECONN' | sed 's/^/lines naming an error: /'
echo "-- host"
uptime | sed 's/.*load/load/'; free -m | awk 'NR==2{print "memory available MiB "$7}'
echo "kernel kills since: $(journalctl -k --since '2026-12-31 06:30 UTC' --no-pager 2>/dev/null </dev/null | grep -ciE 'out of memory|oom-kill')"
echo "-- answer now"
for n in 1 2 3; do curl -s -o /dev/null -m 20 -w 'direct favicon %{http_code} %{time_total}s\n' --resolve app-hamsu.com:443:127.0.0.1 https://app-hamsu.com/favicon.ico </dev/null; done
echo "== end"
