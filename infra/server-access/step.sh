# The firewall also has to come back after a restart. Same rules, same way back if a new sign-in fails.
set -euo pipefail
export LC_ALL=C
systemd-run --quiet --unit=hamsu-firewall-rollback --on-active=240 ufw --force disable
grep '^ENABLED=' /etc/ufw/ufw.conf
systemctl enable ufw 2>&1 | tail -1; systemctl restart ufw
echo "ufw at start: $(systemctl is-enabled ufw), now: $(systemctl is-active ufw), $(ufw status | head -1)"
t=$(awk '$1=="sh"{print $2}' /etc/rc.local); echo "rc.local calls: ${t:-?}"; [ -n "$t" ] && { [ -e "$t" ] && ls -l "$t" || echo "that file does not exist"; }
echo "== end"
