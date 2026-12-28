# Read-only: state after the completed release. Names and states only.
set -uo pipefail
export LC_ALL=C
cd /opt/hamsu
date -u '+now %T'
docker ps -a --format '{{.Names}}|{{.Status}}' | sort
echo "restarts: $(docker ps -aq | xargs docker inspect -f '{{.Name}} {{.RestartCount}}' | awk '$2>0' | tr '\n' ';')"
for f in var/release-unfinished var/vault/rendered/smtp_password var/admin-recovery/first-super-admin.txt; do
  [ -e "$f" ] && echo "present $f $(stat -c '%a %U' "$f")" || echo "absent $f"; done
ls /etc/cron.d | tr '\n' ' '; echo
df -h / | tail -1
for h in app-hamsu.com norvex407.site; do
  echo "$h origin: $(curl -s -o /dev/null --max-time 10 --resolve $h:443:127.0.0.1 -w '%{http_code} tls=%{ssl_verify_result} first=%{time_starttransfer}' https://$h/api/health)"
  echo | timeout 10 openssl s_client -connect 127.0.0.1:443 -servername $h 2>/dev/null | openssl x509 -noout -issuer -enddate
done
echo "== end"
