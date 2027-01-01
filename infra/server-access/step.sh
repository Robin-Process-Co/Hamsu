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
echo "jobs that run by themselves: $(ls /etc/cron.d 2>/dev/null | grep -i hamsu | xargs); timers $(systemctl list-unit-files --type=timer --no-legend 2>/dev/null | grep -i hamsu | awk '{print $1}' | xargs)"
grep -hoE '/opt/hamsu/[A-Za-z0-9._/-]+' /etc/cron.d/*hamsu* /etc/systemd/system/*hamsu* 2>/dev/null | sort | uniq -c | head -20
echo "pinned 2.2.3 image here: $(docker image inspect hashicorp/vault@sha256:e72199e73da8a01306465791ab879b7793136c05c02cac6ed991b6ef3f621820 >/dev/null 2>&1 </dev/null && echo yes || echo no)"
T='code %{http_code} exit %{exitcode} name %{time_namelookup} connect %{time_connect} tls %{time_appconnect} first %{time_starttransfer} total %{time_total} bytes %{size_download}\n'
R=https://registry-1.docker.io/v2/hashicorp/vault
D=sha256:e72199e73da8a01306465791ab879b7793136c05c02cac6ed991b6ef3f621820
AC='Accept: application/vnd.oci.image.index.v1+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.docker.distribution.manifest.v2+json'
W="$(mktemp -d)"; trap 'rm -rf -- "$W"' EXIT
for n in 1 2 3; do curl -s -m 15 -o /dev/null -w "registry $T" https://registry-1.docker.io/v2/ </dev/null; done
for n in 1 2 3; do curl -s -m 15 -o "$W/token" -w "token $T" "https://auth.docker.io/token?service=registry.docker.io&scope=repository:hashicorp/vault:pull" </dev/null; done
python3 -c 'import json,sys; print("header = \"Authorization: Bearer "+json.load(open(sys.argv[1]))["token"]+"\"")' "$W/token" >"$W/auth" 2>/dev/null || echo "no token"
if [ -s "$W/auth" ]; then
  for n in 1 2; do curl -s -m 15 -K "$W/auth" -H "$AC" -o "$W/m" -w "manifest $T" "$R/manifests/$D" </dev/null; done
  M="$(python3 -c 'import json,sys
m=json.load(open(sys.argv[1]))
print(next((x["digest"] for x in m.get("manifests",[]) if x["platform"]["architecture"]=="amd64"),""))' "$W/m" 2>/dev/null)"
  [ -z "$M" ] || curl -s -m 15 -K "$W/auth" -H "$AC" -o "$W/m" -w "manifest amd64 $T" "$R/manifests/$M" </dev/null
  B="$(python3 -c 'import json,sys
print(max(json.load(open(sys.argv[1]))["layers"],key=lambda l:l["size"])["digest"])' "$W/m" 2>/dev/null)"
  for n in 1 2 3; do
    curl -s -m 15 -K "$W/auth" -o /dev/null -D "$W/h" -w "blob, registry part $T" "$R/blobs/$B" </dev/null
    L="$(tr -d '\r' <"$W/h" | sed -n 's/^[Ll]ocation: //p' | head -1)"
    [ -z "$L" ] && { echo "no redirect"; continue; }
    printf 'url = "%s"\n' "$L" >"$W/url"; echo "blob host kind: $(sed -E 's#^https://([^/?]+).*#\1#' <<<"$L" | grep -oE '[a-z0-9-]+\.[a-z]+$')"
    curl -s -m 15 -r 0-2097151 -K "$W/url" -o /dev/null -w "blob host, first 2 MB $T" </dev/null
  done
fi
echo "daemon since 04:20: $(journalctl -u docker --since '2027-01-01 04:20:00 UTC' --no-pager -o cat 2>/dev/null | grep -iE 'docker\.(io|com)|cloudflarestorage|cloudfront' | grep -oE '(timeout awaiting response headers|TLS handshake timeout|i/o timeout|connection (reset|refused)[a-z ]*|no such host|unexpected EOF|context (canceled|deadline exceeded)|toomanyrequests|[45][0-9][0-9] [A-Z][a-z]+)' | sort | uniq -c | xargs)"
echo "which host the errors name: $(journalctl -u docker --since '2027-01-01 04:20:00 UTC' --no-pager -o cat 2>/dev/null | grep -iE 'timeout|error' | grep -oE '(registry-1\.docker\.io|auth\.docker\.io|production[a-z.-]*docker\.com|[a-z0-9.-]*cloudflarestorage\.com)' | sed -E 's/^.*(cloudflarestorage\.com)$/\1/' | sort | uniq -c | xargs)"
echo "== end"
