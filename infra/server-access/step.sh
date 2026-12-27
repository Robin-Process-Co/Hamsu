# Read-only: whether this host has what a first release needs. Changes nothing.
set -euo pipefail
export LC_ALL=C
echo "user=$(id -un) uid=$(id -u) arch=$(uname -m) os=$(. /etc/os-release; echo "$PRETTY_NAME")"
for c in docker python3 openssl curl dig jq git tar flock crontab sha256sum bc node unzip; do printf '%s=%s ' "$c" "$(command -v $c >/dev/null && echo yes || echo NO)"; done; echo
python3 --version; docker version -f 'docker={{.Server.Version}}'; docker compose version
E=$(mktemp -d); echo "compose with an own DOCKER_CONFIG: $(DOCKER_CONFIG=$E docker compose version >/dev/null 2>&1 && echo yes || echo NO)"; echo "buildx: $(DOCKER_CONFIG=$E docker buildx version 2>/dev/null | head -1 || true)"; rmdir "$E" 2>/dev/null || true
echo "/opt/hamsu: $([ -e /opt/hamsu ] && ls -A /opt/hamsu | head -20 | tr '\n' ' ' || echo absent)"
echo "containers=$(docker ps -aq | wc -l) volumes=$(docker volume ls -q | wc -l) images=$(docker images -q | wc -l)"
df -h / | tail -1; free -g | sed -n 2p; nproc; timedatectl show -p Timezone -p NTPSynchronized | tr '\n' ' '; echo
echo "cron: $(systemctl is-active cron)"; echo "listening: $(ss -Hltn | awk '{print $4}' | sed 's/.*://' | sort -un | tr '\n' ' ')"
ufw status | sed -n '1,30p'
for f in /etc/ssh/ssh_host_*_key.pub; do ssh-keygen -lf "$f" | awk '{print $NF, $2}'; done
for u in https://ghcr.io/v2/ https://registry-1.docker.io/v2/ https://registry.npmjs.org/ https://acme-v02.api.letsencrypt.org/directory https://dl-cdn.alpinelinux.org/alpine/; do printf '%s %s\n' "$u" "$(curl -s -o /dev/null -m 10 -w '%{http_code} %{time_total}s' $u || true)" & done; wait
for z in app-hamsu.com norvex407.site; do echo "$z NS: $(dig +short +time=3 NS $z | wc -l) A: $(dig +short +time=3 A $z | wc -l)"; done
echo "== end"
