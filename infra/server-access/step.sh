# Read-only: which download sources answer from this server, and how fast. Nothing is stored.
set -u
code() { curl -s -o /dev/null -m 10 -w "%{http_code} %{time_total}s %{speed_download}B/s" "${@:2}" "$1" 2>/dev/null || true; }
echo "== sources"
while read -r name url; do echo "$name: $(code "$url" -L)"; done <<'L' 
dockerhub-registry https://registry-1.docker.io/v2/
dockerhub-token https://auth.docker.io/token?service=registry.docker.io&scope=repository:library/alpine:pull
dockerhub-blobs https://production.cloudflare.docker.com/
ghcr https://ghcr.io/v2/
ghcr-blobs https://pkg-containers.githubusercontent.com/
quay https://quay.io/v2/
github https://github.com/
npm https://registry.npmjs.org/express/latest
npm-tarball https://registry.npmjs.org/typescript/-/typescript-5.4.5.tgz
alpine https://dl-cdn.alpinelinux.org/alpine/v3.22/main/x86_64/APKINDEX.tar.gz
debian http://deb.debian.org/debian/dists/stable/InRelease
maven https://repo.maven.apache.org/maven2/
pypi https://pypi.org/simple/pip/
letsencrypt https://acme-v02.api.letsencrypt.org/directory
arvan-ranges https://www.arvancloud.ir/en/ips.txt
arvan-docker-mirror https://docker.arvancloud.ir/v2/
L
echo "== manifest of a public image"
t=$(curl -s -m 10 'https://auth.docker.io/token?service=registry.docker.io&scope=repository:library/alpine:pull' | sed -n 's/.*"token":"\([^"]*\)".*/\1/p')
echo "token: $([ -n "$t" ] && echo yes || echo no)"
echo "manifest: $(curl -s -o /dev/null -m 10 -w '%{http_code}' -H "Authorization: Bearer $t" -H 'Accept: application/vnd.oci.image.index.v1+json' https://registry-1.docker.io/v2/library/alpine/manifests/3.22)"
echo "== docker"
docker info --format 'mirrors={{.RegistryConfig.Mirrors}} containers={{.Containers}} images={{.Images}}'
ls -A /opt/hamsu 2>/dev/null | head; df -h / | tail -1; free -m | sed -n 2,3p; nproc
echo "== end"
