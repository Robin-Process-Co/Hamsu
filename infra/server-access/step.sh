# Whether large downloads from the sources of a build complete here. Everything goes to /dev/null.
set -euo pipefail
export LC_ALL=C
show='%{http_code} bytes=%{size_download} seconds=%{time_total} per_second=%{speed_download} %{errormsg}\n'
blob() { # name, registry, token address, repository, tag: the largest layer of the amd64 image
  local t m d a='Accept: application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json'
  t=$(curl -fsS -m 15 "$3" | jq -r '.token // .access_token') || { echo "$1 no token"; return; }
  m=$(curl -fsS -m 15 -H "Authorization: Bearer $t" -H "$a" "https://$2/v2/$4/manifests/$5") || { echo "$1 no manifest"; return; }
  d=$(jq -r '[.manifests[]? | select(.platform.architecture=="amd64" and .platform.os=="linux")][0].digest // empty' <<<"$m")
  [ -z "$d" ] || m=$(curl -fsS -m 15 -H "Authorization: Bearer $t" -H "$a" "https://$2/v2/$4/manifests/$d")
  d=$(jq -r '.layers | max_by(.size) | "\(.digest) \(.size)"' <<<"$m")
  echo "$1 expected=${d#* } $(curl -sSL -m 50 -o /dev/null -w "$show" -H "Authorization: Bearer $t" "https://$2/v2/$4/blobs/${d% *}" 2>/dev/null || true)"
}
hub() { blob "$1" registry-1.docker.io "https://auth.docker.io/token?service=registry.docker.io&scope=repository:$2:pull" "$2" "$3"; }
hub hub-node library/node 24-alpine &
hub hub-kong library/kong latest &
blob ghcr ghcr.io "https://ghcr.io/token?scope=repository:aquasecurity/trivy:pull" aquasecurity/trivy latest &
{ echo "npm $(curl -sSL -m 50 -o /dev/null -w "$show" https://registry.npmjs.org/typescript/-/typescript-5.6.3.tgz 2>/dev/null || true)"; } &
{ echo "alpine $(curl -sSL -m 50 -o /dev/null -w "$show" https://dl-cdn.alpinelinux.org/alpine/latest-stable/main/x86_64/APKINDEX.tar.gz 2>/dev/null || true)"; } &
{ echo "github $(curl -sSL -m 50 -o /dev/null -w "$show" https://github.com/jqlang/jq/releases/download/jq-1.7.1/jq-linux-amd64 2>/dev/null || true)"; } &
{ echo "maven $(curl -sSL -m 50 -o /dev/null -w "$show" https://repo1.maven.org/maven2/org/flywaydb/flyway-core/10.0.0/flyway-core-10.0.0.jar 2>/dev/null || true)"; } &
wait
echo "== end"
