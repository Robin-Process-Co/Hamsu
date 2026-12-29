# Read-only look: room and reachability for a file store and a scanner. No content, no address.
set -uo pipefail
export LC_ALL=C
cd /opt/hamsu
date -u '+now %F %T'
free -m | awk '/^Mem/{print "memory MiB: total "$2", available "$7} /^Swap/{print "swap MiB: "$2}'
echo "cpus: $(nproc)"
echo "largest containers, MiB:"; timeout 25 docker stats --no-stream --format '{{.Name}} {{.MemUsage}}' | sed 's|/.*||' | sort -k2 -h | tail -6
echo "-- signature servers"
for u in https://database.clamav.net/daily.cvd https://database.clamav.net/main.cvd; do echo "$u: $(curl -s -o /dev/null -m 20 -r 0-511 -A 'ClamAV/1.5.5 (OS: Linux, ARCH: x86_64, CPU: x86_64)' -w '%{http_code}' "$u")"; done
echo "version record: $(timeout 10 python3 -c 'import socket; print(len(socket.getaddrinfo("database.clamav.net",443))>0)' 2>&1 | tail -1)"
echo "-- image registry"
echo "docker hub: $(curl -s -o /dev/null -m 20 -w '%{http_code}' https://registry-1.docker.io/v2/)"
echo "file store volume, entries: $(find "$(docker volume inspect -f '{{.Mountpoint}}' hamsu-dev_minio-data)" -mindepth 1 | wc -l)"
echo "== end"
