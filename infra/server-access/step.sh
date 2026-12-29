# Read-only look: slow or failed answers at the edge. Times, methods, paths without query and states only.
set -uo pipefail
export LC_ALL=C HAMSU_ROOT=/opt/hamsu
cd /opt/hamsu
date -u '+now %F %T'
for i in $(docker ps --format '{{.Names}} {{.Image}}' </dev/null | awk '$2~/nginx/ && $1!~/private/{print $1}'); do
  echo "-- $i since $(docker inspect -f '{{.State.StartedAt}}' "$i" </dev/null | cut -c1-19)"
  L="$(docker logs --since 4h "$i" </dev/null 2>&1)"
  acc() { grep -oE '\[[0-9]{2}/[A-Za-z]{3}/[0-9:]{13} [+0-9]+\] "[A-Z]+ [^" ?]*[^"]*" [0-9]{3} [0-9]+' | sed -E 's/\?[^ "]*//; s/[0-9a-fA-F]{8}-[0-9a-fA-F-]{27}/ID/g' | cut -c1-140; }
  echo "requests for the address, by state:"; grep -F '/api/config/publications' <<<"$L" | acc | awk '{print $(NF-1)}' | sort | uniq -c
  echo "its requests in order:"; grep -F '/api/config/publications' <<<"$L" | acc | tail -20
  echo "all 499 and 5xx:"; acc <<<"$L" | awk '$(NF-1)=="499" || $(NF-1)~/^5/' | tail -25
  echo "upstream errors, by kind:"; grep -E '\[(error|crit|warn)\]' <<<"$L" | grep -oE 'upstream (timed out|prematurely closed)[^,]*|connect\(\) failed \([^)]*\)|no live upstreams|host not found' | sort | uniq -c
  echo "their minutes:"; grep -E 'upstream|connect\(\)' <<<"$L" | grep -oE '^[0-9]{4}/[0-9/]+ [0-9]{2}:[0-9]{2}' | sort | uniq -c | tail -15
done
C="$(bash infra/scripts/compose-files.sh)"
a="$($C ps -q admin-panel </dev/null 2>/dev/null | head -1)"
echo "admin-panel started $(docker inspect -f '{{.State.StartedAt}}' "$a" </dev/null | cut -c1-19)"
echo "== end"
