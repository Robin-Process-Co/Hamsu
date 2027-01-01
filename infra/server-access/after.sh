# The new connection is the proof that the host can be reached; only then the timer that puts the old files back is stopped.
if systemctl is-active -q hamsu-dns-back.timer; then
  w() { curl -s -o /dev/null -m 15 -w '%{http_code}' "https://$1/"; }
  m=$(w app-hamsu.com) a=$(w norvex407.site) r=$(ip -4 route show default | wc -l) n=$(docker ps -q | wc -l)
  echo "main $m admin $a route $r running $n"
  if [ "$m" = 200 ] && [ "$a" = 302 ] && [ "$r" = 1 ] && [ "$n" = "$(docker ps -aq | wc -l)" ] && grep -q '^nameserver 185.51.200.1' /etc/resolv.conf; then
    systemctl stop hamsu-dns-back.timer; echo "KEPT: timer $(systemctl is-active hamsu-dns-back.timer)"
  else echo "NOT CONFIRMED: the timer puts the old files back"; fi
fi
export LC_ALL=C
echo "listening on 80 or 443: $(ss -Hltn 'sport = :80 or sport = :443' | wc -l), probe files: $(ls -d /run/hamsu-probe.* 2>/dev/null | wc -l), probe unit: $(systemctl is-active hamsu-probe)"
echo "$(ufw status | head -1), containers: $(docker ps -aq | wc -l)"
echo "== end"
