# Read-only: whether the identity provider answers this server. No credential, no path of a service.
set -euo pipefail
export LC_ALL=C
one() { # address
  local h="${1#https://}" i
  for i in 1 2 3; do curl -sS -o /dev/null -D - -m 12 -w 'dns=%{time_namelookup} connect=%{time_connect} tls=%{time_appconnect} total=%{time_total} status=%{http_code} verify=%{ssl_verify_result}\n' "$1/" 2>&1 | tr -d '\r' | grep -iE '^(dns=|curl:|server:|location:)' | paste -sd' ' | sed "s|^|$h |" || true; done
}
for u in https://api.finnotech.ir https://sandboxapi.finnotech.ir https://docs.finnotech.ir; do one "$u" & done; wait
echo "== end"
