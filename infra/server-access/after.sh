IMG=curlimages/curl:8.12.1@sha256:94e9e444bcba979c2ea12e27ae39bee4cd10bc7041a472c4727a558e213744e6
# A new sign-in works: keep the firewall. Then the checks.
export LC_ALL=C
systemctl stop hamsu-firewall-rollback.timer && echo "automatic switch-off: cancelled"
systemctl stop hamsu-firewall-test 2>/dev/null
systemctl list-timers --all --no-legend | grep -c hamsu-firewall | sed 's/^/timers left: /'
ufw status verbose; systemctl is-enabled ufw
echo "== a container reaches the outside"; docker run --rm "$IMG" -sS -o /dev/null -m 20 -w 'registry from a container: %{http_code}\n' https://registry.npmjs.org/ 2>&1 | tail -2
echo "== end"
