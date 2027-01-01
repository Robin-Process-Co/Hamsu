# Read-only look: published configuration and its state in the services. Settings of the platform and counts only. Nothing is changed.
set -uo pipefail
export LC_ALL=C HAMSU_ROOT=/opt/hamsu
date -u '+now %F %T'
cd /opt/hamsu || exit 1
C="$(bash infra/scripts/compose-files.sh)"
echo "revision in .env: $(grep -m1 '^HAMSU_DEPLOYED_REVISION=' .env | cut -d= -f2 | cut -c1-8)"
echo "== host"
echo "up since $(uptime -s) local; $(date '+%Z %z'); load $(cut -d' ' -f1-3 /proc/loadavg); cpus $(nproc)"
echo "boots:"; journalctl --list-boots --no-pager 2>/dev/null | tail -2 | cut -c1-120
free -m | head -3
grep -H . /proc/pressure/memory /proc/pressure/io /proc/pressure/cpu 2>/dev/null | cut -c1-110
df -h / /var/lib/docker 2>/dev/null | tail -2; df -i / | tail -1
strip() { sed -E 's/[0-9]{1,3}(\.[0-9]{1,3}){3}/IP/g; s/port [0-9]+/port N/g; s/(SHA256:)[^ ]+/\1x/g; s/for [^ ]+ from/for USER from/' | cut -c1-190; }
S="2027-01-01 11:25:00 UTC"; U="2027-01-01 11:45:00 UTC"
echo "== kernel 11:25-11:45"; journalctl -k --utc --no-pager -o short-iso --since "$S" --until "$U" 2>/dev/null | grep -vi "UFW\|veth\|br-\|docker0" | tail -25 | strip
echo "killed or out of memory today: $(journalctl -k --utc --no-pager --since '2027-01-01 00:00:00 UTC' 2>/dev/null | grep -ciE 'out of memory|oom-kill|killed process')"
echo "== ssh 11:25-11:45"; journalctl -u ssh -u sshd --utc --no-pager -o short-iso --since "$S" --until "$U" 2>/dev/null | grep -iE "accepted|disconnect|timeout|closed|reset|error|broken|session|restart|stopp|start" | grep -viE "preauth|invalid user" | tail -20 | strip
echo "== docker, containerd, network 11:25-11:45"; journalctl -u docker -u containerd -u systemd-networkd -u networking -u fail2ban --utc --no-pager -o short-iso --since "$S" --until "$U" 2>/dev/null | tail -25 | strip
echo "== updates or service restarts 11:25-11:45"; journalctl --utc --no-pager -o short-iso --since "$S" --until "$U" _PID=1 2>/dev/null | grep -iE "stopp|start|fail|kill" | grep -viE "session|scope|slice" | tail -12 | strip
echo "== processes of a release (names and age only)"
ps -eo pid,ppid,etimes,rss,comm --sort=-etimes | awk 'NR==1 || $5 ~ /^(docker|docker-compose|docker-buildx|buildkitd|node|npm|next|flock|bash|sh|tsc|esbuild|drone-ssh)/' | tail -45
echo "compose or build commands:"; pgrep -af 'docker.*(compose|buildx).* (build|up|pull)( |$)' | awk '{print $1, $2, $3, $(NF-1), $NF}' | cut -c1-120
echo "release scripts running: $(pgrep -fc 'release-readiness.sh|migration-precheck|main-public-tls-dev|admin-public-tls-dev' || true)"
echo "== release state"
for m in var/release-unfinished; do [ -e $m ] && echo "mark of an unfinished release: yes, $(stat -c %y $m)" || echo "mark of an unfinished release: no"; done
L=var/backups/.recovery-set.lock
if [ -e $L ]; then i=$(stat -c %i $L); grep -q ":$i " /proc/locks && echo "recovery lock: held" || echo "recovery lock: free"; else echo "recovery lock: no file"; fi
echo "== docker"
timeout 20 docker info --format 'server {{.ServerVersion}}, running {{.ContainersRunning}}, stopped {{.ContainersStopped}}, images {{.Images}}' 2>&1 | cut -c1-200
timeout 60 docker system df 2>&1 | head -6
echo "newest images:"; docker images --format '{{.CreatedAt}} {{.Repository}}:{{.Tag}}' | sort -r | head -8 | cut -c1-130
echo "containers (service, state, started):"
docker ps -a --filter label=com.docker.compose.project=hamsu-dev --format '{{.Label "com.docker.compose.service"}} | {{.Status}}' | sort
echo "other containers: $(docker ps -aq | wc -l) in all"
echo "revision in the running services:"
for s in identity-service opportunity-service competition-service contract-service notification-service audit-service config-service admin-panel; do
  id=$(docker ps -q --filter label=com.docker.compose.project=hamsu-dev --filter label=com.docker.compose.service=$s | head -1)
  [ -n "$id" ] && echo "$s $(timeout 15 docker exec "$id" sh -c 'printf %.8s "$HAMSU_DEPLOYED_REVISION"' </dev/null 2>&1 | cut -c1-12) image $(docker inspect -f '{{.Image}}' "$id" | cut -c8-19) restarts $(docker inspect -f '{{.RestartCount}}' "$id")" || echo "$s does not run"
done
echo "== configuration"
q() { timeout 20 $C exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d '"$1"' -qAt -F " "' <<<"SET default_transaction_read_only = on; $2" 2>&1 | head -40 | cut -c1-160; }
echo "published versions, current number, age in hours:"
q config "SELECT count(*), COALESCE(max(version_no) FILTER (WHERE is_current), 0), COALESCE(round(extract(epoch FROM now() - max(published_at)) / 3600)::text, '-') FROM published_config_version"
echo "what the services reported:"
q config "SELECT consumer_service, applied_version_no, round(extract(epoch FROM now() - reported_at)) || 's' FROM consumer_sync_status ORDER BY 1"
echo "settings of the current version:"
K="'publishing.required_approver_count','publishing.min_start_lead_hours','publishing.daily_limit','publishing.platform_timezone','publishing.currency_allowlist','competition.rule_version','policy.min_duration_minutes','policy.max_duration_minutes','allocation.response_deadline_hours','fees.tariff_model','fees.payment_deadline_hours'"
q config "SELECT e.setting_key, e.value FROM published_config_entry e JOIN published_config_version v USING (config_version_id) WHERE v.is_current AND e.setting_key IN ($K) ORDER BY 1"
for db in opportunity competition; do
  echo "$db: applied version, seconds since the last sync, an error is noted, local settings:"
  q $db "SELECT applied_version_no, COALESCE(round(extract(epoch FROM now() - last_synced_at))::text, '-'), last_error IS NOT NULL, (SELECT count(*) FROM config_local_read_model) FROM config_sync_state"
  q $db "SELECT setting_key, value FROM config_local_read_model WHERE setting_key IN ('publishing.required_approver_count','publishing.min_start_lead_hours') ORDER BY 1"
done
echo "accounts, registration requests, real legal texts, test accounts:"
q identity "SELECT (SELECT count(*) FROM user_account), (SELECT count(*) FROM registration_request), (SELECT count(*) FROM legal_text_version), (SELECT count(*) FROM synthetic_test_account)"
echo "fee-debt comparison recorded: $(q identity "SELECT compared_at IS NOT NULL FROM fee_debt_sync")"
echo "list of test mailboxes empty: $(timeout 40 $C exec -T identity-service node -e 'console.log((process.env.REGISTRATION_TEST_MAILBOXES||"").split(",").filter(x=>x.trim()).length===0?"yes":"no")' </dev/null 2>&1 | tail -1 | cut -c1-5)"
echo "== end"
