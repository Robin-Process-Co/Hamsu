# Read-only look: are the pinned images here, and how does the public registry answer. Nothing is pulled, removed or changed.
set -uo pipefail
export LC_ALL=C
date -u '+now %F %T'
for i in hashicorp/vault:2.2.3@sha256:e72199e73da8a01306465791ab879b7793136c05c02cac6ed991b6ef3f621820 hashicorp/vault:2.2.2@sha256:18c03dcc5589b1a67eb3c7bd74d6982747f0d835a285516b87e3992f085de5a4 node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33; do
  docker image inspect "$i" >/dev/null 2>&1 </dev/null && echo "here: $i" || echo "NOT here by this digest: $i"; done
echo "other tags of the same names: $(docker images --digests --format '{{.Repository}}:{{.Tag}} {{.Digest}}' </dev/null | grep -E '^(hashicorp/vault|node):' | cut -c1-110 | xargs)"
echo "build cache: $(docker builder du </dev/null 2>/dev/null | tail -3 | xargs)"
echo "registry mirrors configured: $(docker info -f '{{len .RegistryConfig.Mirrors}}' </dev/null 2>/dev/null)"
for n in 1 2 3 4 5; do curl -s -o /dev/null -m 20 -w "registry-1 %{http_code} exit %{exitcode} name %{time_namelookup}s connect %{time_connect}s tls %{time_appconnect}s total %{time_total}s\n" https://registry-1.docker.io/v2/ </dev/null; done
for n in 1 2 3; do curl -s -o /dev/null -m 20 -w "auth %{http_code} exit %{exitcode} total %{time_total}s\n" "https://auth.docker.io/token?service=registry.docker.io&scope=repository:library/node:pull" </dev/null; done
for i in hashicorp/vault@sha256:e72199e73da8a01306465791ab879b7793136c05c02cac6ed991b6ef3f621820 node@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33; do
  timeout 60 docker manifest inspect "$i" </dev/null >/tmp/hamsu-look.$$ 2>&1; echo "manifest ${i%%@*}: exit $? $(grep -iE 'error|timeout|denied|toomany|refused|EOF|no such' /tmp/hamsu-look.$$ | head -1 | sed -E 's/[0-9]{1,3}(\.[0-9]{1,3}){3}/<ip>/g' | cut -c1-400)"; rm -f "/tmp/hamsu-look.$$"; done
echo "daemon, last pull errors:"; journalctl -u docker --since '4 hours ago' --no-pager -o cat 2>/dev/null | grep -iE 'registry-1|docker.io' | grep -oE '(net/http: [^"\\]*|TLS handshake timeout|i/o timeout|connection (reset|refused)[^"\\]*|toomanyrequests[^"\\]*|no such host|EOF|context (canceled|deadline exceeded)|4[0-9][0-9] [A-Z][a-z]+)' | sort | uniq -c | sort -rn | head
echo "== end"
