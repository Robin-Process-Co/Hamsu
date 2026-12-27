# Read-only: what the stopped first start left on this host.
set -euo pipefail
export LC_ALL=C
if [ -e /opt/hamsu ] || [ -L /opt/hamsu ]; then stat -c '%n %F %a %U %y' /opt/hamsu; find /opt/hamsu -maxdepth 3 -printf '%P %y %s %TY-%Tm-%Td %TH:%TM\n' | head -40; else echo "/opt/hamsu absent"; fi
[ ! -e /opt/hamsu/var/deploy-target ] || { echo "mark: [$(tr -c '[:print:]\n' '?' </opt/hamsu/var/deploy-target | head -c 60)]"; }
echo "containers=$(docker ps -aq | wc -l) volumes=$(docker volume ls -q | wc -l) shell=$(getent passwd root | cut -d: -f7)"
echo "== end"
