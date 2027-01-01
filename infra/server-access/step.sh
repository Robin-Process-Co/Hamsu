# Read-only look: what runs, since when a service is stopped, and what the signature updater reports. Nothing is changed.
set -uo pipefail
export LC_ALL=C
date -u '+now %F %T'
T=$(mktemp) || exit 1; trap 'rm -f -- "$T"' EXIT
cd /opt/hamsu || exit 1
echo "releases running: $(pgrep -fc 'docker.*(compose|buildx).* (build|up|pull)( |$)')"
echo "== services: name | state | health | exit | revision | image | pinned as"
for id in $(docker ps -aq --filter label=com.docker.compose.project --no-trunc); do
  docker inspect -f '{{index .Config.Labels "com.docker.compose.service"}} | {{.State.Status}} | {{if .State.Health}}{{.State.Health.Status}}{{else}}-{{end}} | {{.State.ExitCode}} | {{slice (printf "%.12s" (index .Config.Labels "org.opencontainers.image.revision")) 0}} | {{printf "%.19s" .Image}} | {{.Config.Image}}' "$id" 2>/dev/null
done | sed -E 's/@sha256:([0-9a-f]{12})[0-9a-f]*/@\1/' | sort | cut -c1-200
echo "== stopped services: started, finished (UTC)"
for id in $(docker ps -aq --filter status=exited --filter label=com.docker.compose.project); do docker inspect -f '{{index .Config.Labels "com.docker.compose.service"}} {{.State.StartedAt}} {{.State.FinishedAt}} exit={{.State.ExitCode}} oom={{.State.OOMKilled}}' "$id"; done | sort
echo "== signature updater"
for id in $(docker ps -aq --no-trunc); do
  case "$(docker inspect -f '{{index .Config.Labels "com.docker.compose.service"}}' "$id")" in *signature*|*clamav*|*malware*|*freshclam*)
    docker inspect -f '-- {{index .Config.Labels "com.docker.compose.service"}} {{.State.Status}} since {{.State.StartedAt}} restarts={{.RestartCount}}' "$id"
    docker logs --timestamps "$id" >"$T" 2>&1 </dev/null
    echo "lines $(wc -l <"$T")"
    echo "error kinds: count, first, last"
    grep -iE 'error|fail|warn|forbidden|cool|timeout|could not|can.t' "$T" | sed -E 's/^([0-9T:-]{19})[^ ]* +/\1 /; s/[0-9]{1,3}(\.[0-9]{1,3}){3}/<address>/g' \
      | awk '{t=$1; $1=""; gsub(/[A-Z][a-z]{2} [A-Z][a-z]{2} +[0-9]+ [0-9:]{8} [0-9]{4}( -> )?/,""); gsub(/[0-9]{4}-[0-9]{2}-[0-9]{2}[ T][0-9:]{8}/,"<time>"); k=substr($0,1,150); if(!(k in f))f[k]=t; l[k]=t; n[k]++} END{for(k in n) print n[k], f[k], l[k], k}' | sort -rn | head -14
    ;;
  esac
done
echo "== name lookup and route"
echo "host resolver: $(grep -c '^nameserver' /etc/resolv.conf) entries, local stub: $(grep -q '^nameserver 127\.' /etc/resolv.conf && echo yes || echo no); docker daemon has own dns setting: $(grep -q '"dns"' /etc/docker/daemon.json 2>/dev/null && echo yes || echo no)"
for h in database.clamav.net registry-1.docker.io auth.docker.io ghcr.io; do
  s=$(date +%s%N); n=$(timeout 15 getent ahosts "$h" | awk '{print $1}' | sort -u | wc -l); e=$(( ($(date +%s%N)-s)/1000000 )); echo "$h addresses=$n in ${e}ms"
done
echo "registry, one plain request each (status, connect, tls, total):"
for h in registry-1.docker.io auth.docker.io; do curl -s -o /dev/null --max-time 25 -w "$h %{http_code} %{time_connect} %{time_appconnect} %{time_total}" "https://$h/v2/" ; echo " curl=$?"; done
echo "docker daemon, registry trouble in 24 h: count, first, last"
journalctl -u docker --since '-24 hours' -o short-iso --utc --no-pager 2>/dev/null | grep -iE 'docker\.io|registry' | grep -iE 'timeout|refused|reset|EOF|no such host|unreachable|TLS|deadline|40[0-9]|50[0-9]' | sed -E 's/[0-9]{1,3}(\.[0-9]{1,3}){3}(:[0-9]+)?/<address>/g' \
  | awk '{t=$1; k=""; if(/no such host/)k="DNS"; else if(/TLS handshake/)k="TLS"; else if(/i\/o timeout|dial tcp/)k="connect"; else if(/deadline|Client.Timeout/)k="timeout"; else if(/reset|EOF/)k="cut"; else k="other"; if(!(k in f))f[k]=t; l[k]=t; n[k]++} END{for(k in n)print n[k],f[k],l[k],k}'
echo "== registry mirror or proxy"
echo "mirror in daemon: $(docker info -f '{{len .RegistryConfig.Mirrors}}' 2>/dev/null) ; proxy in daemon: $(docker info -f '{{if or .HTTPProxy .HTTPSProxy}}yes{{else}}no{{end}}' 2>/dev/null); builder config file: $(ls /etc/buildkit/buildkitd.toml /root/.docker/buildx/buildkitd.default.toml 2>/dev/null | wc -l)"
echo "node base present: $(docker images --digests --no-trunc 2>/dev/null | grep -c '5f34ae84')"
echo "queues named dlq: $(docker exec "$(docker ps -q --filter label=com.docker.compose.service=rabbitmq | head -1)" rabbitmqctl -q list_queues name --no-table-headers </dev/null 2>/dev/null | grep dlq | tr '\n' ' ')"
echo "== end"
