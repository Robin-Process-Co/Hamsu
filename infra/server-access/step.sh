# Read-only look: revision, health and the release marker. No program is started in any container.
set -uo pipefail
export LC_ALL=C HAMSU_ROOT=/opt/hamsu
cd /opt/hamsu
date -u '+now %F %T'
echo "release marker present: $([ -e var/release-unfinished ] && echo "yes, since $(date -u -r var/release-unfinished '+%F %T')" || echo no)"
C="$(bash infra/scripts/compose-files.sh)"
for s in frontend admin-panel identity-service opportunity-service competition-service contract-service notification-service audit-service config-service; do
  i="$($C ps -q "$s" </dev/null 2>/dev/null | head -1)"; [ -n "$i" ] || { echo "$s: not running"; continue; }
  docker inspect -f "$s {{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}no-healthcheck{{end}} restarts={{.RestartCount}} started={{.State.StartedAt}} revision={{index .Config.Labels \"org.opencontainers.image.revision\"}}" "$i" </dev/null
done
echo "not running or unhealthy: $($C ps -a --format '{{.Service}} {{.State}} {{.Health}} {{.ExitCode}}' </dev/null 2>/dev/null | awk '($2!="running" && $4!=0) || $3=="unhealthy"{print $1}' | xargs)"
echo "paused: $(docker ps -q --filter status=paused </dev/null | wc -l)"
echo "newest predeploy copies: $(ls -d var/backups/predeploy-* | tail -2 | xargs -n1 basename | xargs)"
echo "== end"
