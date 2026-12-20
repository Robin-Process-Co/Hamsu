#!/usr/bin/env bash
# Prove Admin container can deliver to the isolated Mailpit sink (no Vault password touch).
# Does not call the real provider. Safe metadata only.
set -euo pipefail
cd /opt/hamsu
COMPOSE="docker compose -f docker-compose.dev.yml -f docker-compose.vault.yml"
SINK_HOST="${SMTP_SINK_HOST:-hamsu-admin-smtp-sink}"
SINK_PORT="${SMTP_SINK_PORT:-1025}"
TO="${SMTP_SINK_TO:-smtp-ui-verify@hamsu.test}"
REF="sink-check-$(date +%s)"

# Clear sink messages via host-published API if available
if curl -fsS "http://127.0.0.1:18025/api/v1/messages" >/dev/null 2>&1; then
  curl -fsS -X DELETE "http://127.0.0.1:18025/api/v1/messages" >/dev/null || true
fi

$COMPOSE exec -T admin-panel node <<NODE
const nodemailer = require("nodemailer");
(async () => {
  const transporter = nodemailer.createTransport({
    host: process.env.SINK_HOST || "${SINK_HOST}",
    port: Number(process.env.SINK_PORT || "${SINK_PORT}"),
    secure: false,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
  });
  await transporter.sendMail({
    from: "admin-sink-check@hamsu.test",
    to: "${TO}",
    subject: "Hamsu Admin SMTP sink check",
    text: "Isolated sink transport check",
    headers: { "X-Hamsu-Smtp-Test-Id": "${REF}" },
  });
  console.log("sink_transport=accepted");
  console.log("reference_id=${REF}");
})().catch((e) => {
  console.log("sink_transport=failed code=" + (e && e.code ? e.code : "unknown"));
  process.exit(1);
});
NODE

sleep 1
COUNT="$(curl -fsS "http://127.0.0.1:18025/api/v1/messages" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("total",0))')"
echo "sink_message_count=${COUNT}"
if [[ "${COUNT}" != "1" ]]; then
  echo "RESULT=FAIL"
  exit 1
fi
echo "RESULT=PASS"
