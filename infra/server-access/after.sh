export LC_ALL=C
systemctl stop hamsu-firewall-rollback.timer && echo "automatic switch-off: cancelled"
echo "$(ufw status | head -1), rules: $(ufw status | grep -c ALLOW), at start: $(systemctl is-enabled ufw)"
docker ps -aq | wc -l | sed 's/^/containers: /'; docker volume ls -q | wc -l | sed 's/^/volumes: /'
systemctl list-units --all --no-legend 'hamsu-*' | wc -l | sed 's/^/helper units left: /'
echo "== end"
