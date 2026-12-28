# Read-only: do both CDN addresses answer from this network.
set -uo pipefail
export LC_ALL=C
for ip in 185.143.233.235 185.143.234.235; do for h in app-hamsu.com norvex407.site; do
  for n in 1 2 3; do curl -s -o /dev/null --connect-timeout 10 --max-time 20 --resolve $h:443:$ip -w "$h $ip code=%{http_code} connect=%{time_connect} total=%{time_total}\n" https://$h/api/health & done; done; done; wait
echo "== end"
