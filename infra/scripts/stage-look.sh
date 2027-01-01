#!/usr/bin/env bash
# What runs on the stage host, without a session on it. Read-only: nothing is written, started or restarted.
#
# The output goes to a public log. It holds names of services and queues from this repository, states, queue
# counts, image IDs and revisions, never an address, an account, a setting, a log line or a message. stage-look.yml
# sends this file over the connection, so it does not depend on what the last release left on the host.
set -euo pipefail
ROOT="${HAMSU_ROOT:-/opt/hamsu}"
fail() { echo "look: FAIL - $*"; exit 1; }
unread=0
unread() { echo "$1 unreadable"; unread=1; }

[[ "$(cat "$ROOT/var/deploy-target" 2>/dev/null)" == stage ]] || fail "this is not the stage host"
busy() {
  local held
  for held in release-run.lock backups/.recovery-set.lock; do
    if [[ -e "$ROOT/var/$held" ]] && ! flock -n "$ROOT/var/$held" true; then return 0; fi
  done
  return 1
}
if busy; then fail "a release or a recovery set runs; nothing was read"; fi
echo "look: $(date -u +%FT%TZ)"

ids="$(docker ps -aq --filter label=com.docker.compose.project=hamsu-dev 2>/dev/null)" || fail "the containers cannot be listed"
[[ -n "$ids" ]] || fail "there is no container"
running=" "
while read -r id; do
  line="$(docker inspect -f '{{index .Config.Labels "com.docker.compose.service"}} {{.State.Status}} health={{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}} image={{.Image}} revision={{with index .Config.Labels "org.opencontainers.image.revision"}}{{.}}{{else}}none{{end}}' "$id" 2>/dev/null)" || { unread container; continue; }
  if [[ ! "$line" =~ ^[a-z0-9-]+\ [a-z]+\ health=[a-z]+\ image=sha256:[0-9a-f]+\ revision=[A-Za-z0-9._-]+$ ]]; then unread container; continue; fi
  echo "container $line"
  read -r service state _ <<<"$line"
  if [[ "$state" == running ]]; then running+="$service "; fi
done <<<"$ids"

# The same question that a release asks at its end.
for entry in identity-service:3001 opportunity-service:3002 competition-service:3003 contract-service:3004 notification-service:3005 audit-service:3006 config-service:3007; do
  service="${entry%%:*}"
  if [[ "$running" != *" $service "* ]]; then echo "ready $service not running"; continue; fi
  answer="$(timeout 20 docker exec "hamsu-dev-$service-1" node -e "fetch('http://127.0.0.1:${entry##*:}/ready').then(r=>process.stdout.write(String(r.status))).catch(()=>process.stdout.write('error'))" </dev/null 2>/dev/null)" || answer=""
  if [[ "$answer" =~ ^([0-9]{3}|error)$ ]]; then echo "ready $service $answer"; else unread "ready $service"; fi
done

# Name, waiting messages, consumers. Nothing is taken from a queue.
queues="$(timeout 60 docker exec hamsu-dev-rabbitmq-1 rabbitmqctl -q list_queues --no-table-headers name messages consumers </dev/null 2>/dev/null)" || queues=""
if [[ -n "$queues" ]] && ! grep -qvE $'^[A-Za-z0-9._-]+\t[0-9]+\t[0-9]+$' <<<"$queues"; then
  while IFS=$'\t' read -r name messages consumers; do echo "queue $name messages=$messages consumers=$consumers"; done <<<"$queues"
else
  unread queues
fi

if busy; then fail "a release or a recovery set began meanwhile; the answers are mixed"; fi
[[ "$unread" == 0 ]] || fail "a part could not be read"
echo "look: COMPLETE"
