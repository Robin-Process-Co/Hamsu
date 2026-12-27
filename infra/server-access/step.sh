# Read-only: what the release left when its time ran out. Names, states and times only.
set -euo pipefail
export LC_ALL=C
date -u '+now %T'
docker ps -a --format '{{.Names}}|{{.Status}}' | sort
echo "-- release scripts still running"; ps -eo etime,args --sort=-etimes | grep -E 'infra/scripts/|docker compose|docker-compose|flyway' | grep -v grep | cut -c1-110 | sed -E 's/(token|password|secret)[=: ][^ ]+/\1=<x>/Ig' || echo none
echo "-- marks"; ls -l --time-style=+%T /opt/hamsu/var | awk '{print $1,$6,$7}' | head -30
stat -c '%a %U %s %n' /opt/hamsu/var/admin-recovery /opt/hamsu/var/admin-recovery/* | sed 's#/opt/hamsu/##'
grep -cE '^HAMSU_DEPLOYED_REVISION=3459e23f' /opt/hamsu/.env
echo "restarts: $(docker ps -aq | xargs -r docker inspect -f '{{.Name}}={{.RestartCount}}' | grep -v '=0$' | tr '\n' ' ')"
df -h / | tail -1
echo "== end"
