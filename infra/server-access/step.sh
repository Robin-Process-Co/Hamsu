# Read-only look at a running release. States, names, ages and counts only: no arguments, settings or secrets.
set -uo pipefail
export LC_ALL=C HAMSU_ROOT=/opt/hamsu
cd /opt/hamsu
date -u '+now %F %T'; uptime | sed 's/.*load/load/'; free -m | awk 'NR==2{print "memory MiB total "$2" available "$7}'; df -Pk /var/lib/docker | awk 'NR==2{print "disk used "$5" free GiB "int($4/1048576)}'
echo "-- scripts and build tools running: age in seconds, name"
ps -eo pid=,ppid=,etimes=,comm=,args= | python3 -c '
import re,sys
for l in sys.stdin:
    p=l.split(None,4)
    if len(p)<5: continue
    s=re.findall(r"infra/scripts/([A-Za-z0-9._-]+)",p[4])
    if s or p[3] in ("docker","docker-compose","docker-buildx","buildkitd","npm","curl","sleep","apt-get","git","tsc","flyway"):
        sub=[w for w in p[4].split()[1:12] if w in ("compose","build","up","pull","exec","run","wait","ps","logs","stop","buildx","bake","install","ci")]
        print(p[2],p[3],*sorted(set(s)),*sub)' | sort -rn | head -40
echo "-- containers: name, state, health, image revision, started"
docker ps -aq | xargs -r docker inspect -f '{{.Name}} {{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}-{{end}} exit={{.State.ExitCode}} restarts={{.RestartCount}} {{printf "%.7s" (index .Config.Labels "org.opencontainers.image.revision")}} {{printf "%.19s" .State.StartedAt}}' | sort -k7
echo "release marker: $([ -e var/release-unfinished ] && echo present || echo absent)"
echo "-- newest images"
docker image ls --format '{{.Repository}} {{.CreatedAt}}' | grep -i hamsu | head -14
echo "-- newest container events, last 60 minutes"
timeout 5 docker events --since 60m --until 0s --filter type=container --format '{{.Time}} {{.Action}} {{.Actor.Attributes.name}}' 2>/dev/null | grep -vE ' exec_|health_status' | tail -12 | cut -c1-120
echo "-- network to registries"
for h in registry-1.docker.io ghcr.io registry.npmjs.org dl-cdn.alpinelinux.org; do echo "$h $(curl -s -o /dev/null -m 8 -w '%{http_code} %{time_total}s' https://$h/ 2>/dev/null)"; done
echo "== end"
