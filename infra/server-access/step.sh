# Read-only look: one setting of the login manager.
set -uo pipefail
date -u '+now %F %T'
echo "KillUserProcesses in force: $(busctl get-property org.freedesktop.login1 /org/freedesktop/login1 org.freedesktop.login1.Manager KillUserProcesses 2>&1 | cut -c1-60)"
echo "set in a file: $(grep -rhsE '^\s*KillUserProcesses' /etc/systemd/logind.conf /etc/systemd/logind.conf.d /run/systemd/logind.conf.d /usr/lib/systemd/logind.conf.d | head -3 | tr '\n' ' ')"
echo "registry trouble, samples:"
journalctl -u docker --since '-24 hours' -o cat --no-pager 2>/dev/null | grep -iE 'docker\.io|registry' | grep -iE 'timeout|refused|reset|EOF|no such host|unreachable|TLS|deadline|40[0-9]|50[0-9]' \
  | sed -E 's/[0-9]{1,3}(\.[0-9]{1,3}){3}(:[0-9]+)?/<address>/g; s/time="[^"]*"//; s/[0-9a-f]{12,}/<id>/g; s/[a-z0-9]{25}/<ref>/g' | cut -c1-230 | sort | uniq -c | sort -rn | head -12
echo "== end"
