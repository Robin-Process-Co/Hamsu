# Read-only: where the slow connection comes from. Public pages only.
set -u
T=fr.app-hamsu.com
f=$(curl -s -m 15 "https://$T/" | grep -oE '/_next/static/[^"]+\.js' | sort -u | head -12)
pull() { for p in $f; do curl -s -o /dev/null -m 12 -w '%{http_code} %{size_download} %{time_total} %{exitcode}\n' $1 "https://$T$p"; done; }
echo "== one connection per file"; pull "" 
echo "== one connection per file, http1.1"; pull "--http1.1"
echo "== all over one connection"
a=(); for p in $f; do a+=(-o /dev/null "https://$T$p"); done
curl -s -m 60 -w '%{http_code} %{size_download} %{time_total}\n' "${a[@]}"
echo "== other foreign hosts"
for u in https://registry.npmjs.org/typescript/-/typescript-5.4.5.tgz https://proof.ovh.net/files/1Mb.dat https://speed.hetzner.de/ https://github.com/; do curl -sL -o /dev/null -m 15 -w "%{http_code} %{size_download}B %{time_total}s\n" $u; done
echo "== loss"; ping -c 40 -i 0.25 -W 2 $T | tail -2
echo "== path mtu"; for s in 1472 1400 1300; do ping -c 2 -W 2 -M do -s $s $T >/dev/null 2>&1 && echo "$s ok" || echo "$s no"; done
echo "== end"
