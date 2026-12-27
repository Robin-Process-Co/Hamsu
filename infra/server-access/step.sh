# Read-only: how the two servers reach each other, over the public web port of the other one.
set -u
T=fr.app-hamsu.com
echo "== connections (seconds: connect, tls, total)"
for i in 1 2 3 4 5 6 7 8 9 10; do curl -s -o /dev/null -m 10 -w '%{http_code} %{time_connect} %{time_appconnect} %{time_total}\n' "https://$T/" || echo failed; done
echo "== volume"
f=$(curl -s -m 15 "https://$T/" | grep -oE '/_next/static/[^"]+\.js' | sort -u | head -12)
s=$(date +%s%N); n=0; for p in $f; do b=$(curl -s -m 15 "https://$T$p" | wc -c); n=$((n+b)); done; e=$(( ($(date +%s%N)-s)/1000000 ))
echo "bytes=$n ms=$e"
echo "== one long connection"
curl -s -m 60 -o /dev/null $(for i in $(seq 1 40); do echo "https://$T/robots.txt"; done) --rate 60/m -w '%{http_code} %{num_connects}\n' 2>/dev/null | sort | uniq -c
echo "== clock"; timedatectl show -p NTPSynchronized; echo "== end"
