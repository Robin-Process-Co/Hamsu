# Read-only: the address by which this host is seen outside.
export LC_ALL=C
date -u '+now %F %T'
echo "eth0: $(ip -4 -o addr show eth0 | awk '{print $4}' | paste -sd' ')"
for u in https://api.ipify.org https://ifconfig.me/ip https://checkip.amazonaws.com https://icanhazip.com; do (echo "$u $(curl -4 -s -m 12 -w ' %{http_code}' $u | tr -d '\n' | head -c 60)") & done; wait
echo "cloudflare: $(curl -4 -s -m 12 https://1.1.1.1/cdn-cgi/trace | grep -E '^(ip|loc)=' | paste -sd' ')"
for p in 80 443; do timeout 6 bash -c "exec 3<>/dev/tcp/135.181.245.179/$p" 2>/dev/null && echo "relay port $p open" || echo "relay port $p closed"; done
echo "== end"
