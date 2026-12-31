# Read-only look: can this host reach the package mirrors, and what does compose do with a service without a build. Nothing of the running system is touched.
set -uo pipefail
export LC_ALL=C
date -u '+now %F %T'
docker compose version --short </dev/null
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
printf 'services:\n  a:\n    image: hello-world\n' >"$T/c.yml"
docker compose -p hamsu-look -f "$T/c.yml" build a </dev/null 2>&1 | cut -c1-160; echo "build of a service without build: exit ${PIPESTATUS[0]}"
E="$(docker ps -q --filter label=com.docker.compose.service=edge-proxy | head -1)"; echo "edge image built $(docker image inspect -f '{{.Created}}' "$(docker inspect -f '{{.Image}}' "$E" </dev/null)" </dev/null | cut -c1-19)"
for u in http://archive.ubuntu.com/ubuntu/dists/noble/InRelease http://security.ubuntu.com/ubuntu/dists/noble-security/InRelease http://archive.ubuntu.com/ubuntu/dists/jammy/InRelease https://dl-cdn.alpinelinux.org/alpine/v3.22/main/x86_64/APKINDEX.tar.gz https://dl-cdn.alpinelinux.org/alpine/v3.21/main/x86_64/APKINDEX.tar.gz; do
  curl -s -o /dev/null -m 25 -w "%{http_code} %{size_download} bytes %{time_total}s ${u}\n" "$u" </dev/null; done
for m in library/redis:7.4.12-alpine library/kong:3.9.5; do timeout 40 docker manifest inspect "$m" >/dev/null 2>&1 </dev/null; echo "registry answers for $m: exit $?"; done
echo "== end"
