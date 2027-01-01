# Read-only look around a release: versions, states, yes/no answers and counts only. Nothing is changed and no value is shown.
set -uo pipefail
export LC_ALL=C HAMSU_ROOT=/opt/hamsu
date -u '+now %F %T'
cd /opt/hamsu || exit 1
C="$(bash infra/scripts/compose-files.sh)"
echo "revision: $(grep -m1 '^HAMSU_DEPLOYED_REVISION=' .env | cut -d= -f2 | cut -c1-8)"
V=hamsu-dev-vault-1
echo "vault: $(timeout 10 docker exec $V vault status 2>/dev/null </dev/null | grep -E '^(Initialized|Sealed|Version|Storage Type) ' | xargs)"
echo "vault container: $(docker inspect -f '{{.Config.Image}} started {{.State.StartedAt}} restarts {{.RestartCount}}' $V </dev/null)"
echo "vault image digest: $(docker image inspect -f '{{index .RepoDigests 0}}' "$(docker inspect -f '{{.Image}}' $V </dev/null)" </dev/null)"
for i in $(docker ps -aq --filter label=com.docker.compose.service </dev/null); do docker inspect -f '{{index .Config.Labels "com.docker.compose.service"}} {{.Config.Image}} {{.State.Status}} restarts {{.RestartCount}}' "$i" </dev/null; done | grep '^vault-agent' | sed -E 's/@sha256:([0-9a-f]{8})[0-9a-f]*/@\1/' | sort | while read -r name rest; do
  id="$(docker ps -aq --filter "label=com.docker.compose.service=$name" </dev/null | head -1)"
  start="$(docker inspect -f '{{.State.StartedAt}}' "$id" </dev/null)"
  log="$(docker logs --since "$start" "$id" 2>&1 </dev/null)"
  echo "$name $rest, rendered $(grep -c 'rendered ' <<<"$log"), error lines $(grep -c '\[ERROR\]' <<<"$log"), last error $(grep '\[ERROR\]' <<<"$log" | tail -1 | cut -c1-20)"
done
J='const {loadFinnotechRuntimeConfig}=require("@hamsu/shared");loadFinnotechRuntimeConfig().then(c=>console.log(c&&c.secret?"yes":"no"),()=>console.log("not readable"))'
echo "identity-service reads its configuration from Vault: $(timeout 40 $C exec -T identity-service node -e "$J" </dev/null 2>&1 | tail -1 | cut -c1-20)"
for s in identity-service notification-service admin-panel opportunity-service competition-service contract-service; do
  id="$($C ps -q "$s" </dev/null 2>/dev/null | head -1)"; [ -n "$id" ] || { echo "$s: not running"; continue; }
  echo "$s: $(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$id" </dev/null), secret log lines of trouble in 30 min $(docker logs --since 30m "$id" 2>&1 </dev/null | grep -icE 'vault.*(fail|error|denied|sealed|unavailable)|permission denied')"
done
for f in /opt/hamsu/var/backups/recovery-*.tar.gpg; do echo "set $(basename "$f" | cut -c10-25) $(stat -c %s "$f") $(sha256sum "$f" | cut -c1-8)"; done
echo "disk: $(df -h --output=pcent,avail /opt/hamsu | tail -1 | xargs)"
echo "containers: $(docker ps -q </dev/null | wc -l) running, $(docker ps -q --filter health=unhealthy </dev/null | wc -l) unhealthy, $(docker ps -q --filter status=restarting </dev/null | wc -l) restarting"
# Read-only look: how fast two public registries deliver the start of a large file. Nothing is kept or changed.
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
  for n in 1 2 3 4 5; do
    curl -s -m 15 -K "$W/auth" -o /dev/null -D "$W/h" "$3/blobs/${B%% *}" </dev/null
    L="$(tr -d '\r' <"$W/h" | sed -n 's/^[Ll]ocation: //p' | head -1)"; [ -n "$L" ] || { echo "$1: no redirect"; continue; }
    printf 'url = "%s"\n' "$L" >"$W/url"
    curl -s -m 20 -r 0-20971519 -K "$W/url" -o /dev/null -w "$1, first 20 MB $T" </dev/null
  done
}
probe github "https://ghcr.io/token?service=ghcr.io&scope=repository:aquasecurity/trivy:pull" https://ghcr.io/v2/aquasecurity/trivy latest
echo "== end"
