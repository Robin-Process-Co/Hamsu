# After the restart: reads only.
export LC_ALL=C
echo "kernel $(uname -r), up $(uptime -p), boot id $(cat /proc/sys/kernel/random/boot_id)"
systemctl is-system-running; systemctl --failed --no-legend | head
echo "docker $(systemctl is-active docker) $(docker version --format '{{.Server.Version}}')"
[ -f /var/run/reboot-required ] && echo "restart still needed" || echo "no restart needed"
sshd -T | grep -E '^(port|permitrootlogin|passwordauthentication) '
echo "== end"
