# Read-only look: how fast two public registries deliver the start of a large file. Nothing is kept or changed.
set -uo pipefail
export LC_ALL=C
date -u '+now %F %T'
W="$(mktemp -d)"; trap 'rm -rf -- "$W"' EXIT
T='code %{http_code} exit %{exitcode} first %{time_starttransfer} total %{time_total} bytes %{size_download} speed %{speed_download}\n'
AC='Accept: application/vnd.oci.image.index.v1+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.docker.distribution.manifest.v2+json'
probe() { # name, token address, repository address, reference
  curl -s -m 15 -o "$W/token" "$2" </dev/null
  python3 -c 'import json,sys; print("header = \"Authorization: Bearer "+json.load(open(sys.argv[1]))["token"]+"\"")' "$W/token" >"$W/auth" 2>/dev/null || { echo "$1: no token"; return; }
  curl -s -m 15 -K "$W/auth" -H "$AC" -o "$W/m" "$3/manifests/$4" </dev/null
  M="$(python3 -c 'import json,sys
m=json.load(open(sys.argv[1]))
print(next((x["digest"] for x in m.get("manifests",[]) if x["platform"]["architecture"]=="amd64"),""))' "$W/m" 2>/dev/null)"
  [ -z "$M" ] || curl -s -m 15 -K "$W/auth" -H "$AC" -o "$W/m" "$3/manifests/$M" </dev/null
  B="$(python3 -c 'import json,sys
l=max(json.load(open(sys.argv[1]))["layers"],key=lambda l:l["size"]); print(l["digest"],l["size"])' "$W/m" 2>/dev/null)"
  echo "$1: largest layer ${B#* } bytes"
  for n in 1 2 3; do
    curl -s -m 15 -K "$W/auth" -o /dev/null -D "$W/h" "$3/blobs/${B%% *}" </dev/null
    L="$(tr -d '\r' <"$W/h" | sed -n 's/^[Ll]ocation: //p' | head -1)"; [ -n "$L" ] || { echo "$1: no redirect"; continue; }
    printf 'url = "%s"\n' "$L" >"$W/url"
    curl -s -m 20 -r 0-20971519 -K "$W/url" -o /dev/null -w "$1, first 20 MB $T" </dev/null
  done
}
probe github "https://ghcr.io/token?service=ghcr.io&scope=repository:aquasecurity/trivy:pull" https://ghcr.io/v2/aquasecurity/trivy latest
probe hub "https://auth.docker.io/token?service=registry.docker.io&scope=repository:hashicorp/vault:pull" https://registry-1.docker.io/v2/hashicorp/vault sha256:e72199e73da8a01306465791ab879b7793136c05c02cac6ed991b6ef3f621820
echo "== end"
