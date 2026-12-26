# Step 3: firewall. Incoming only SSH (its present port), 80 and 443. It switches itself off after four
# minutes unless a new sign-in cancels that. No SSH change.
set -euo pipefail
export LC_ALL=C
port=$(sshd -T | awk '$1=="port"{print $2}'); [[ "$port" =~ ^[0-9]+$ ]]
ss -Htn state established "sport = :$port" | grep -q . || { echo "this session does not use port $port, firewall not switched on"; exit 1; }
[ "$(ufw status | head -1)" = "Status: inactive" ] || { echo "the firewall is already on"; ufw status verbose; exit 1; }
grep -E '^(IPV6|DEFAULT_FORWARD_POLICY)=' /etc/default/ufw
systemd-run --quiet --unit=hamsu-firewall-rollback --on-active=240 ufw --force disable
ufw default deny incoming; ufw default allow outgoing
ufw allow "$port/tcp" comment 'SSH'; ufw allow 80/tcp comment 'HTTP'; ufw allow 443/tcp comment 'HTTPS'
ufw --force enable
# A listener for the test from outside; it ends by itself.
systemd-run --quiet --unit=hamsu-firewall-test --property=RuntimeMaxSec=200 --property=DynamicUser=yes --property=WorkingDirectory=/usr/share/doc/ufw python3 -m http.server 18080
sleep 2; curl -s -o /dev/null -m 5 -w 'listener on the host itself: %{http_code}\n' http://127.0.0.1:18080/
echo "== rc.local"; systemctl show rc-local -p Result -p ExecMainStatus; ls -l /etc/rc.local; echo "lines $(wc -l </etc/rc.local), first line: $(head -1 /etc/rc.local | cut -c1-40)"; echo "programs named: $(awk '!/^#/&&NF{print $1}' /etc/rc.local | grep -v = | sort -u | paste -sd' ')"
echo "== end"
