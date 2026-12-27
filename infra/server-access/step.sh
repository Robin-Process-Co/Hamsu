# Read-only: how far the running first release is. Names, states and times only.
set -euo pipefail
export LC_ALL=C
date -u '+now %T'
docker ps -a --format '{{.Names}}|{{.Status}}' | sort
echo "-- images"; docker images --format '{{.Repository}}:{{.Tag}} {{.CreatedSince}} {{.Size}}' | grep -E 'hamsu' | head -30
echo "-- working"; ps -eo etime,comm,args --sort=-etimes | grep -E 'docker|buildx|npm|apk|curl|certbot|infra/scripts' | grep -vE 'dockerd|containerd|grep' | sed -E 's/(token|password|secret|key)[=: ][^ ]+/\1=<x>/Ig' | awk '{print substr($0,1,130)}' | head -20
echo "-- log of the builds"; docker buildx history ls 2>/dev/null | awk '{print substr($0,1,120)}' | head -20 || true
uptime; df -h / | tail -1
i=$(ip route show default | awk '{print $5; exit}'); a=$(cat /sys/class/net/$i/statistics/rx_bytes); sleep 10; b=$(cat /sys/class/net/$i/statistics/rx_bytes); echo "received per second: $(( (b-a)/10240 )) KiB"
echo "certificates: $(ls /opt/hamsu/var/certbot/conf/live 2>/dev/null | grep -v README | tr '\n' ' ')"
echo "== end"
