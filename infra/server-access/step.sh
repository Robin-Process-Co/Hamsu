# Read-only look: transport security of the mail relay and counts of waiting messages. Nothing is sent or changed.
set -uo pipefail
export LC_ALL=C HAMSU_ROOT=/opt/hamsu
date -u '+now %F %T'
cd /opt/hamsu || exit 1
C="$(bash infra/scripts/compose-files.sh)"
q() { timeout 20 $C exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d '"$1"' -qAt -F " "' <<<"SET default_transaction_read_only = on; $2" 2>&1 | head -60 | cut -c1-160; }
echo "releases running: $(pgrep -fc 'docker.*(compose|buildx).* (build|up|pull)( |$)')"
echo "== mail relay of identity-service"
timeout 60 $C exec -T identity-service node - <<'JS' 2>&1 | tail -6 | cut -c1-120
const { resolveSmtpTransportConfig } = require("./dist/mail.js");
const cfg = resolveSmtpTransportConfig();
console.log("relay set:", cfg.host ? "yes" : "no", "| user set:", cfg.user ? "yes" : "no", "| password file readable:", cfg.password ? "yes" : "no");
console.log("port:", [25, 465, 587, 2525].includes(cfg.port) ? cfg.port : "other");
if (cfg.host) {
  // Greeting, EHLO, QUIT. No sign-in and no message.
  const s = require("net").connect({ host: cfg.host, port: cfg.port });
  let text = "", said = false;
  const end = (word) => { console.log("STARTTLS offered:", word); s.destroy(); process.exit(0); };
  s.setTimeout(20000, () => end("unknown, no answer"));
  s.on("error", () => end("unknown, no connection"));
  s.on("data", (d) => {
    text += d;
    if (!said && /^220 /m.test(text)) { said = true; text = ""; s.write("EHLO localhost\r\n"); }
    else if (said && /^250 /m.test(text)) { s.write("QUIT\r\n"); end(/^250[ -]STARTTLS\s*$/im.test(text) ? "yes" : "no"); }
  });
}
JS
echo "== queues: name, ready, unacknowledged, consumers"
for v in $(timeout 40 $C exec -T rabbitmq rabbitmqctl -q list_vhosts name --no-table-headers </dev/null 2>/dev/null); do
  echo "vhost $v"; timeout 40 $C exec -T rabbitmq rabbitmqctl -q -p "$v" list_queues name messages_ready messages_unacknowledged consumers --no-table-headers </dev/null 2>/dev/null | sort | cut -c1-120
done
echo "== outbox: type, state, count, first day, last day"
for d in identity opportunity competition contract config; do echo "-- $d"; q $d "SELECT event_type, status, count(*), min(created_at)::date, max(created_at)::date FROM outbox_message GROUP BY 1,2 ORDER BY 1,2"; done
echo "== parties"
echo "accounts: $(q identity 'SELECT count(*) FROM user_account' | tail -1); listed test accounts: $(q identity 'SELECT count(*) FROM synthetic_test_account' | tail -1); trading parties: $(q identity 'SELECT count(*) FROM trading_party' | tail -1); restriction revisions: $(q identity 'SELECT count(*) FROM party_restriction_revision' | tail -1)"
echo "opportunities: $(q opportunity 'SELECT count(*) FROM opportunity' | tail -1); competitions: $(q competition 'SELECT count(*) FROM competition' | tail -1)"
echo "== end"
