# Read-only look: reachability and health of the host. Nothing is changed.
set -uo pipefail
export LC_ALL=C
date -u '+now %F %T'; echo "up since $(uptime -s)"; uptime; free -m | sed -n 1,3p; df -h / | tail -1
echo "== ssh"; systemctl is-active ssh sshd ssh.socket 2>&1 | tr '\n' ' '; echo
systemctl show ssh -p ActiveEnterTimestamp -p NRestarts 2>/dev/null
ss -ltnH | awk '{print $4}' | sed 's/.*://' | sort -n | uniq | tr '\n' ' '; echo
echo "== firewall"; systemctl is-active fail2ban ufw nftables 2>&1 | tr '\n' ' '; echo
fail2ban-client status sshd 2>/dev/null | grep -E 'Currently|Total' 
ufw status 2>/dev/null | head -20
iptables -S INPUT 2>/dev/null | head -20
find /etc/ufw /etc/nftables.conf /etc/fail2ban /etc/ssh -newermt '2027-01-01 19:51:00' -type f 2>/dev/null | head
echo "== work"; who | wc -l; ls /opt/hamsu/var/release-run.lock /opt/hamsu/var/backups/.recovery-set.lock 2>/dev/null
journalctl --since '2027-01-02 05:50' -u ssh --no-pager 2>/dev/null | grep -ciE 'connection|accepted|failed|timeout'
journalctl --since '2027-01-01 20:30' -k --no-pager 2>/dev/null | grep -iE 'conntrack|oom|link is|syn flood' | tail -5 | cut -c1-160
docker ps -q | wc -l; docker ps --filter health=unhealthy -q | wc -l
echo "== end"
