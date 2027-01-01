# Read-only look at the state after a release that lost its connection. Nothing is changed.
set -uo pipefail
export LC_ALL=C HAMSU_ROOT=/opt/hamsu
date -u '+now %F %T'
cd /opt/hamsu || exit 1
C="$(bash infra/scripts/compose-files.sh)"
echo "revision in .env: $(grep -m1 '^HAMSU_DEPLOYED_REVISION=' .env | cut -d= -f2 | cut -c1-8)"
q() { timeout 20 $C exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d '"$1"' -qAt -F " "' <<<"SET default_transaction_read_only = on; $2" 2>&1 | head -40 | cut -c1-160; }
echo "== processes of a release"
ps -eo pid,ppid,etimes,comm --sort=-etimes | awk '$4 ~ /^(docker|docker-compose|docker-buildx|flock|bash|ssh|sshd)/ && $4 !~ /proxy/'
echo "compose or build commands:"; pgrep -af 'docker.*(compose|buildx).* (build|up|pull)( |$)' | awk '{print $1, $(NF-1), $NF}' | cut -c1-120
[ -e var/release-unfinished ] && echo "mark of an unfinished release: yes, $(TZ=UTC stat -c %y var/release-unfinished)" || echo "mark of an unfinished release: no"
i=$(stat -c %i var/backups/.recovery-set.lock 2>/dev/null); grep -q ":$i " /proc/locks && echo "lock: held by pid $(grep ":$i " /proc/locks | awk '{print $5}' | tr '\n' ' ')" || echo "lock: free"
echo "== docker since 11:30 UTC"
echo "failed fetches: $(journalctl -u docker --since '2027-01-01 11:30:00 UTC' --no-pager | grep -c 'fetch failed')"
journalctl -u docker --utc --since '2027-01-01 11:30:00 UTC' --no-pager -o short-iso | grep -iE "fetch failed|error" | sed -E 's/[0-9]{1,3}(\.[0-9]{1,3}){3}(:[0-9]+)?/IP/g; s/time="[^"]*" //' | cut -c1-25,45-330 | tail -8
journalctl -u ssh -u sshd --utc --since '2027-01-01 11:25:00 UTC' --no-pager -o short-iso | grep -iE "timeout|closed|disconnect|reset|session closed" | grep -viE "preauth|invalid" | sed -E 's/[0-9]{1,3}(\.[0-9]{1,3}){3}/IP/g; s/port [0-9]+/port N/g' | tail -6 | cut -c1-170
echo "newest images:"; docker images --format '{{.CreatedAt}} {{.Repository}}:{{.Tag}}' | sort -r | head -6 | cut -c1-110
echo "== containers"
docker ps -a --filter label=com.docker.compose.project=hamsu-dev --format '{{.Label "com.docker.compose.service"}} | {{.Status}}' | sort | grep -v vault-agent
for s in identity-service opportunity-service competition-service contract-service notification-service audit-service config-service admin-panel frontend; do
  id=$(docker ps -aq --filter label=com.docker.compose.project=hamsu-dev --filter label=com.docker.compose.service=$s | head -1)
  [ -n "$id" ] && docker inspect -f "$s {{ printf \"%.8s\" (index .Config.Labels \"org.opencontainers.image.revision\") }} {{ .State.Status }} created {{ printf \"%.19s\" .Created }} restarts {{ .RestartCount }}" "$id"
done
for d in opportunity competition contract notification config audit; do echo "$d migrations: $(q $d "SELECT max(version::int) || ', failed ' || count(*) FILTER (WHERE NOT success) FROM flyway_schema_history WHERE version ~ '^[0-9]+\$'" | tail -1)"; done
echo "identity migrations, newest: $(q identity "SELECT filename FROM schema_bootstrap WHERE filename ~ '^V[0-9]+__' ORDER BY substring(filename from '^V([0-9]+)')::int DESC LIMIT 1" | tail -1)"
echo "release children:"; for p in $(pgrep -f 'marketplace-flyway-dev|broker-provision|vault-smtp-dev|finnotech-vault|admin-runtime|admin-operator-contract|service-identity|notification-vault|audit-database|public-tls-dev|runtime-secrets|postdeploy-verify|file-store-provision|release-readiness' || true); do tr '\0' ' ' </proc/$p/cmdline 2>/dev/null | grep -oE 'infra/scripts/[a-z0-9.-]+' | head -1; done | sort | uniq -c
echo "== local base images"
docker image ls --digests --format '{{.Repository}}:{{.Tag}} {{.Digest}} {{.CreatedSince}}' | grep -vE '^hamsu-dev-' | sort | cut -c1-170
echo "flyway by digest: $(docker image inspect -f '{{join .RepoDigests " "}}' $(docker image ls -q flyway/flyway) 2>/dev/null | sort -u | tr '\n' ' ')"
echo "docker hub answers: $(curl -s -m 20 -o /dev/null -w '%{http_code} in %{time_total}s' https://registry-1.docker.io/v2/)"
echo "== lost connection (UTC)"
mask() { sed -E 's/([0-9]{1,3}\.){3}[0-9]{1,3}/IP/g; s/([0-9a-f]{0,4}:){3,}[0-9a-f]{0,4}/IP6/g; s/port [0-9]+/port N/g'; }
for w in "11:28:00 11:38:00" "12:13:00 12:20:00"; do set -- $w
  echo "-- window $1 to $2"
  echo "kernel:"; TZ=UTC journalctl -k --utc --since "2027-01-01 $1 UTC" --until "2027-01-01 $2 UTC" --no-pager -o short-iso 2>/dev/null | grep -viE 'veth|br-[0-9a-f]+: port|entered (blocking|forwarding|disabled|promiscuous)|UFW' | tail -12 | cut -c1-200 | mask
  echo "blocked by the firewall: $(journalctl -k --since "2027-01-01 $1 UTC" --until "2027-01-01 $2 UTC" --no-pager 2>/dev/null | grep -c 'UFW BLOCK')"
  echo "units:"; journalctl --utc --since "2027-01-01 $1 UTC" --until "2027-01-01 $2 UTC" --no-pager -o short-iso _PID=1 2>/dev/null | grep -iE 'ssh|network|ufw|firewall|nftables|fail2ban|resolved|docker|oom' | tail -10 | cut -c1-180 | mask
  echo "sshd other than normal closings:"; journalctl --utc --since "2027-01-01 $1 UTC" --until "2027-01-01 $2 UTC" --no-pager -o short-iso -t sshd 2>/dev/null | grep -iE 'timeout|reset|error|broken|fatal|lost|exceeded|not responding|closed by' | tail -10 | cut -c1-170 | mask
  echo "network services:"; journalctl --utc --since "2027-01-01 $1 UTC" --until "2027-01-01 $2 UTC" --no-pager -o short-iso -u systemd-networkd -u NetworkManager 2>/dev/null | grep -v veth | tail -6 | cut -c1-170 | mask
done
echo "== load and memory now"; uptime; free -m | head -2; df -h / | tail -1
[ -d /var/log/sysstat ] && { echo "sar:"; LC_ALL=C TZ=UTC sar -q -s 11:20:00 -e 12:25:00 2>/dev/null | tail -12; } || echo "no sar records"
echo "== interface"; D=$(ip -o route show default | awk '{print $5; exit}'); ip -s link show dev "$D" | tail -4; echo "tcp: $(nstat -az TcpRetransSegs TcpExtTCPTimeouts TcpExtTCPAbortOnTimeout 2>/dev/null | awk 'NR>1{printf "%s=%s ",$1,$2}')"
echo "== sshd keepalive"; sshd -T 2>/dev/null | grep -iE '^(clientalive|tcpkeepalive|logingracetime)'; echo "systemd-run: $(command -v systemd-run || echo none) ($(systemctl --version | head -1))"
echo "== end"
