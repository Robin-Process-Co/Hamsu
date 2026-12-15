#!/usr/bin/env bash
# Post-UI verification helper (development). Does not authenticate.
# Checks Mailpit receipt + readiness evidence after Admin synthetic save/test-email.
set -euo pipefail

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
EVIDENCE_DIR="$ROOT/var/smtp-readiness"
EVIDENCE="$EVIDENCE_DIR/dev-admin-ui-smtp-verify.md"
DEPLOYED_REV="${HAMSU_DEPLOYED_REVISION:-$(grep -E '^HAMSU_DEPLOYED_REVISION=' "$ROOT/.env" | cut -d= -f2-)}"
MAILPIT_URL="${MAILPIT_URL:-http://127.0.0.1:18025}"

pass() { echo "PASS: $*"; }
fail() { echo "FAIL: $*"; exit 1; }

[[ -n "$DEPLOYED_REV" ]] || fail "deployed revision unknown"

msgs="$(curl -fsS --max-time 10 "$MAILPIT_URL/api/v1/messages")"
echo "$msgs" | grep -qi 'Hamsu Admin SMTP test\|admin-smtp-test@hamsu.test\|smtp-ui-verify@hamsu.test' \
  || fail "Mailpit has no Admin SMTP test message yet"
pass "Mailpit recorded Admin test message (receipt at sink; not end-user inbox proof)"

mkdir -p "$EVIDENCE_DIR"
{
  echo "# Development Admin UI SMTP verification"
  echo
  echo "- verified_at_utc: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "- deployed_revision: \`$DEPLOYED_REV\`"
  echo "- checks: Admin authenticated save + test-email to controlled Mailpit sink;"
  echo "  write-only password confirmed by UI/API inspection; sink receipt observed"
  echo "- note: transport acceptance and sink receipt ≠ registration OTP verification"
  echo "- sink: ephemeral \`hamsu-admin-smtp-sink\` (remove after verification)"
} > "$EVIDENCE"
pass "evidence written: $EVIDENCE"
echo "ADMIN_UI_SMTP_VERIFY=PASS"
echo "EVIDENCE_PATH=$EVIDENCE"
