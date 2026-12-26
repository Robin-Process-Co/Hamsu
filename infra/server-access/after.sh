export LC_ALL=C
echo "listening on 80 or 443: $(ss -Hltn 'sport = :80 or sport = :443' | wc -l), probe files: $(ls -d /run/hamsu-probe.* 2>/dev/null | wc -l), probe unit: $(systemctl is-active hamsu-probe)"
echo "$(ufw status | head -1), containers: $(docker ps -aq | wc -l)"
echo "== end"
