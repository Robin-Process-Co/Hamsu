# Read-only: database log setting, and the client address the edge takes from a request through the CDN.
# Results only ("equal" / "not equal"); no address is printed.
set -uo pipefail
export LC_ALL=C HAMSU_ROOT=/opt/hamsu
cd /opt/hamsu
date -u '+now %F %T'
C="$(bash infra/scripts/compose-files.sh)"
echo "installed: $(cat var/deployed-sha 2>/dev/null || cat DEPLOYED_SHA 2>/dev/null || $C images --format json identity-service 2>/dev/null | grep -oE '[0-9a-f]{40}' | head -1)"
for s in $($C config --services 2>/dev/null | grep -iE 'postgres' | sort); do
  id="$($C ps -q "$s")"; [ -n "$id" ] || { echo "$s: not running"; continue; }
  echo "$s: $(timeout 20 $C exec -T "$s" sh -c 'psql -U "$POSTGRES_USER" -d postgres -Atc "SHOW log_error_verbosity"' </dev/null 2>&1 | cut -c1-120) (started $(docker inspect -f '{{.State.StartedAt}}' "$id" | cut -c1-19))"
done
edge="$($C ps -q | xargs -r docker inspect -f '{{.Name}} {{.Config.Image}}' | grep -iE 'edge' | head -1 | cut -d' ' -f1 | tr -d /)"
echo "edge container: $edge"
own="$(ip -4 route get 1.1.1.1 | sed -nE 's/.* src ([0-9.]+).*/\1/p')"
for h in app-hamsu.com norvex407.site; do
  m="e5-$(head -c6 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  code="$(curl -4 -s -o /dev/null -m 20 -w '%{http_code}' -H 'X-Forwarded-For: 203.0.113.7' -H 'X-Real-IP: 203.0.113.8' "https://$h/robots.txt?$m")"
  sleep 2
  line="$(docker logs --since 1m "$edge" 2>&1 | grep -F "$m" | head -1)"
  seen="${line%% *}"
  [ -n "$line" ] && found=yes || found=no
  [ "$seen" = "$own" ] && r=equal || r="not equal"
  case "$seen" in 203.0.113.*) r="$r (false address)";; esac
  echo "$h through the CDN: status $code, in the edge log: $found, address of the sender: $r"
  d="$(curl -4 -sk -o /dev/null -m 10 -w '%{http_code}' --resolve "$h:443:$own" -H "X-Real-IP: 203.0.113.8" "https://$h/robots.txt?direct-$m"; echo " exit $?")"
  echo "$h direct, with a false X-Real-IP: status $d"
done
echo "containers: $(docker ps -aq --filter label=com.docker.compose.project | wc -l), log drivers: $(docker ps -aq | xargs docker inspect -f '{{.HostConfig.LogConfig.Type}} {{index .HostConfig.LogConfig.Config "max-size"}} {{index .HostConfig.LogConfig.Config "max-file"}}' | sort | uniq -c | tr '\n' ';')"
echo "log files outside Docker: $(find var /var/log/nginx -name '*.log' -type f 2>/dev/null | wc -l)"
echo "== end"
