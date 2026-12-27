# Sending direction: zero bytes to an address that does not exist. Nothing is stored on either side.
set -u
T=fr.app-hamsu.com
z=$(mktemp); 
echo "== send to the other server"
for k in 10 100 400 900 900 900; do head -c $((k*1000)) /dev/zero >$z
curl -s -o /dev/null -m 25 -X POST -H 'Expect:' -H 'Content-Type: application/octet-stream' --data-binary @$z -w "${k}k: %{http_code} sent=%{size_upload} %{time_total}s exit=%{exitcode}\n" "https://$T/api/v1/link-check-does-not-exist"; done
echo "== receive, three connections at once"
f=$(curl -s -m 15 "https://$T/" | grep -oE '/_next/static/[^"]+\.js' | sort -u | sed -n 5p)
for i in 1 2 3; do curl -s -o /dev/null -m 15 -w '%{size_download} %{time_total} exit=%{exitcode}\n' "https://$T$f" & done; wait
rm -f "$z"; echo "== end"
