#!/usr/bin/env bash
# Controlled synthetic SMTP delivery smoke via Mailpit (development host).
# Does not use the Admin browser session. Never touches the live SMTP settings file or the
# stored password: the smoke uses its own temporary overlay outside the identity mount.
set -euo pipefail

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
cd "$ROOT"
compose_files="$(HAMSU_ROOT="$ROOT" bash "$ROOT/infra/scripts/compose-files.sh")"
read -ra COMPOSE <<<"$compose_files"
SETTINGS_HOST="$(mktemp /tmp/hamsu-mailpit-smoke.XXXXXX.json)"
export SETTINGS_HOST
PASSWORD_FILE_HOST="$ROOT/var/vault/rendered/smtp_password"
mkdir -p "$(dirname "$PASSWORD_FILE_HOST")"
trap 'rm -f "$SETTINGS_HOST" "$PASSWORD_FILE_HOST"; docker rm -f hamsu-mailpit-smoke >/dev/null 2>&1 || true' EXIT

pass() { echo "PASS: $*"; }
fail() { echo "FAIL: $*"; exit 1; }

# Start ephemeral Mailpit on the compose backend network.
docker rm -f hamsu-mailpit-smoke >/dev/null 2>&1 || true
MAILPIT_IMAGE="axllent/mailpit:v1.27.10"
docker pull "$MAILPIT_IMAGE" >/dev/null 2>&1 || MAILPIT_IMAGE="axllent/mailpit:latest"
docker run -d --name hamsu-mailpit-smoke \
  -p 127.0.0.1:11025:1025 \
  -p 127.0.0.1:18025:8025 \
  "$MAILPIT_IMAGE" >/dev/null || fail "mailpit start"

ROOT_TOKEN=$(python3 -c 'import json; print(json.load(open("/opt/hamsu/var/vault/keys/init.json"))["root_token"])')
"${COMPOSE[@]}" exec -T -e VAULT_TOKEN="$ROOT_TOKEN" vault \
  vault kv get -field=password secret/dev/main/smtp > "$PASSWORD_FILE_HOST"
chmod 600 "$PASSWORD_FILE_HOST"
test -s "$PASSWORD_FILE_HOST" || fail "empty password file"
pass "Vault password rendered for smoke"

python3 - <<'PY'
import json, os
from pathlib import Path
path = Path(os.environ["SETTINGS_HOST"])
path.write_text(json.dumps({
  "host": "127.0.0.1",
  "port": 11025,
  "user": "",
  "from": "vault-smoke@hamsu.test",
}), encoding="utf-8")
PY

# Send with Python smtplib (no extra npm dependency). Confirms Vault password file is non-empty
# while Mailpit accepts unauthenticated local smoke traffic.
python3 - <<'PY'
import json, os, smtplib
from email.message import EmailMessage
from pathlib import Path
overlay = json.loads(Path(os.environ["SETTINGS_HOST"]).read_text(encoding="utf-8"))
password = Path("/opt/hamsu/var/vault/rendered/smtp_password").read_text(encoding="utf-8").replace("\r", "").replace("\n", "")
assert password, "password missing"
msg = EmailMessage()
msg["From"] = overlay["from"]
msg["To"] = "smoke@hamsu.test"
msg["Subject"] = "Hamsu Vault SMTP smoke"
msg.set_content("synthetic")
with smtplib.SMTP(overlay["host"], int(overlay["port"]), timeout=20) as smtp:
    smtp.send_message(msg)
print("send_ok")
PY
pass "SMTP send to Mailpit"

sleep 1
curl -fsS "http://127.0.0.1:18025/api/v1/messages" | grep -q 'Hamsu Vault SMTP smoke\|smoke@hamsu.test' \
  || fail "mailpit did not record message"
pass "Mailpit recorded message (transport acceptance ≠ inbox confirmation)"

rm -f "$SETTINGS_HOST"
docker rm -f hamsu-mailpit-smoke >/dev/null 2>&1 || true
pass "temporary Mailpit + overlay removed"
echo "MAILPIT_SMOKE=PASS"
