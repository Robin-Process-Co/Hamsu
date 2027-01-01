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
# The registration limit as the running service has it: yes/no and the count of entries, no address, no request.
P='const l=require("./dist/registration-limit.js"),e=process.env,n=(e.REGISTRATION_TEST_MAILBOXES||"").split(",").filter(x=>x.trim()).length;
console.log("environment is stage: "+(e.HAMSU_APP_ENV==="stage"?"yes":"no"));
console.log("registration limited: "+(l.registrationLimited()?"yes":"no"));
console.log("list of test mailboxes empty: "+(n===0?"yes":"no"));
console.log("an address that is not on a list may register: "+(l.mayRegister("nobody@example.com")?"yes":"no"))'
timeout 40 $C exec -T identity-service node -e "$P" </dev/null 2>&1 | grep -E '^(environment|registration|list|an address)' || echo "limit: not readable"
ID="$($C ps -q identity-service </dev/null | head -1)"
echo "identity-service image revision: $(docker inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$ID" </dev/null | cut -c1-8)"
ED="$($C ps -q edge-proxy </dev/null | head -1)"
echo "edge: lines with the code limit in the loaded files $(timeout 20 docker exec "$ED" nginx -T 2>/dev/null </dev/null | grep -c 'zone=main_codes')"
echo "== end"
