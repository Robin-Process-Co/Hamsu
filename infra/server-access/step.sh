# Read-only: what this host has at rest.
export LC_ALL=C
date -u '+now %F %T'
echo "cpus $(nproc), load $(cut -d' ' -f1-3 /proc/loadavg)"; free -m; df -h / /var/lib/docker | awk '!s[$1]++'
grep -E '^(some|full)' /proc/pressure/memory; echo "steal: $(vmstat 1 5 | tail -4 | awk '{s+=$17; i+=$15} END {print s/4 "%, idle " i/4 "%"}')"
echo "out of memory since start: $(journalctl -k --no-pager 2>/dev/null | grep -ci 'out of memory')"
echo "== end"
