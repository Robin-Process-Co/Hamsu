# Read-only look: states and counts only. No value, person, address or secret; nothing is written, nothing is sent.
set -uo pipefail
export LC_ALL=C HAMSU_ROOT=/opt/hamsu
cd /opt/hamsu || exit 1
date -u '+now %F %T'
C="$(bash infra/scripts/compose-files.sh)"
q() { timeout 20 $C exec -T "$1" sh -c 'psql -U "$POSTGRES_USER" -d '"$2"' -qAt -F " "' <<<"SET default_transaction_read_only = on; $3" 2>&1 | head -30 | cut -c1-160; }
echo "== 1 space"
df -h / /var/lib/docker | awk 'NR==1||!s[$6]++'; df -i / | tail -1
free -m | head -3; uptime
timeout 60 docker system df
echo "dangling images: $(docker images -qf dangling=true | wc -l)"
echo "== 2 processes and containers"
echo "build or compose processes: $(pgrep -fc 'docker.*(compose|buildx).* (build|up|pull)( |$)')"
echo "release job processes: $(pgrep -fc 'var/release-run|release-run\.sh')"
for f in var/release-run.lock var/backups/.recovery-set.lock; do [ -e "$f" ] && { i=$(stat -c %i "$f"); echo "$f held: $(awk -v i="$i" '{split($6,a,":"); if(a[3]==i)n++} END{print n+0}' /proc/locks)"; } || echo "$f absent"; done
ls -d var/release-run*/ var/*maint* 2>/dev/null
echo "timers of ours: $(systemctl list-timers --all --no-legend 2>/dev/null | grep -c hamsu)"
echo "containers $(docker ps -aq | wc -l), running $(docker ps -q | wc -l), unhealthy $(docker ps -q --filter health=unhealthy | wc -l), starting $(docker ps -q --filter health=starting | wc -l)"
docker ps -aq | xargs docker inspect -f '{{.Name}} {{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}-{{end}} restarts={{.RestartCount}} started={{.State.StartedAt}} {{index .Config.Labels "org.opencontainers.image.revision"}}' | sed -E 's/(:[0-9]{2})\.[0-9]+Z/\1Z/' | awk '{print $1,$2,$3,$4,$5,substr($6,1,8)}' | sort
echo "== 3 broker"
b() { timeout 40 $C exec -T rabbitmq rabbitmqctl -q "$@" </dev/null 2>/dev/null | tr -d '\r'; }
echo "stream_queue: $(b eval 'rabbit_feature_flags:is_enabled(stream_queue).')"
echo "alarms: $(b eval 'rabbit_alarm:get_alarms().')"
echo "policies: $(b list_policies --no-table-headers | grep -c .)"
b list_queues name type messages_ready messages_unacknowledged consumers state --no-table-headers | sort
echo "== 4 migrations: last, applied, failed"
for d in identity opportunity competition contract notification config; do echo "$d $(q postgres $d "SELECT (SELECT version FROM flyway_schema_history WHERE version IS NOT NULL AND success ORDER BY installed_rank DESC LIMIT 1), count(*) FILTER (WHERE success), count(*) FILTER (WHERE NOT success) FROM flyway_schema_history")"; done
echo "== 5 registration"
echo "published legal texts: $(q postgres identity "SELECT count(*) FROM legal_text_version"); test texts: $(q postgres identity "SELECT count(*) FROM test_legal_text_version"); test ends: $(q postgres identity "SELECT count(*) FROM test_registration_end")"
echo "drafts by status: $(q postgres identity "SELECT status, count(*) FROM legal_document_draft GROUP BY 1" | xargs)"
echo "accounts: $(q postgres identity "SELECT count(*) FROM user_account"); listed as a test: $(q postgres identity "SELECT count(*) FROM synthetic_test_account")"
echo "code e-mails by state: $(q postgres identity "SELECT status, coalesce(error_code,'-'), count(*), max(attempted_at)::timestamp(0) FROM registration_email_delivery_attempt GROUP BY 1,2" | paste -sd';')"
echo "last code e-mail: $(q postgres identity "SELECT status, attempted_at::timestamp(0) FROM registration_email_delivery_attempt ORDER BY attempted_at DESC LIMIT 1")"
timeout 40 $C exec -T identity-service node -e '
const {registrationLimited:l}=require("./dist/registration-limit.js");console.log("registration limited: "+l()+", entries "+(process.env.REGISTRATION_TEST_MAILBOXES||"").split(",").filter(Boolean).length);
const c=require("net").connect({host:"smtp.gmail.com",port:587,timeout:8000});let d=false;const e=(x)=>{if(!d){d=true;console.log("mail server greets: "+x);c.destroy();process.exit(0)}};c.on("data",b=>e(String(b).startsWith("220")?"yes":"no"));c.on("timeout",()=>e("timeout"));c.on("error",()=>e("no"));' </dev/null 2>&1 | cut -c1-120
echo "== end"
