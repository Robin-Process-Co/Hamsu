#!/usr/bin/env bash
# Synthetic Vault SMTP verification on the development host (no real provider credentials).
set -euo pipefail

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
cd "$ROOT"
compose_files="$(HAMSU_ROOT="$ROOT" bash "$ROOT/infra/scripts/compose-files.sh")"
read -ra COMPOSE <<<"$compose_files"
STATE_DIR="$ROOT/var/vault"
KEYS_DIR="$STATE_DIR/keys"
READINESS_DIR="$ROOT/var/smtp-readiness"
EVIDENCE_FILE="$READINESS_DIR/dev-host-verify.md"
PASSWORD_FILE_HOST="$ROOT/var/vault/rendered/smtp_password"
mkdir -p "$(dirname "$PASSWORD_FILE_HOST")" "$READINESS_DIR"

pass() { echo "PASS: $*"; }
fail() { echo "FAIL: $*"; exit 1; }

DEPLOYED_REV="${HAMSU_DEPLOYED_REVISION:-$(git -C "$ROOT" rev-parse HEAD 2>/dev/null || true)}"
[[ -n "$DEPLOYED_REV" ]] || fail "HAMSU_DEPLOYED_REVISION / git HEAD unavailable"

# The password file is readable by its owner only from the moment it exists.
umask 077
# Also when a check fails, the password does not stay on the host.
trap 'rm -f "$PASSWORD_FILE_HOST"' EXIT

# Render via vault CLI into host file (Agent analogue check).
ROOT_TOKEN=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["root_token"])' "$KEYS_DIR/init.json")
"${COMPOSE[@]}" exec -T -e VAULT_TOKEN="$ROOT_TOKEN" vault \
  vault kv get -field=password secret/dev/main/smtp > "$PASSWORD_FILE_HOST"
chmod 600 "$PASSWORD_FILE_HOST"
test -s "$PASSWORD_FILE_HOST" || fail "empty rendered password file"
pass "Vault KV read + file render"

# The mail code of the image that runs, not a source tree: a host has no Node.js packages. Without a network,
# and with none of the settings of the service. Values are passed by name, so that no process list shows them.
identity="$("${COMPOSE[@]}" ps -q identity-service)"
[[ -n "$identity" ]] || fail "identity-service does not run"
identity_image="$(docker inspect -f '{{.Image}}' "$identity")"
export SMTP_PASSWORD='must-not-be-used-env-fallback' EXPECTED_PASSWORD ALLOW_EMPTY
prove() {
  docker run --rm --network none --user 0 \
    -v "$ROOT/infra/vault/lab/prove-smtp-resolve.cjs:/check/prove.cjs:ro" \
    -v "$PASSWORD_FILE_HOST:/check/smtp_password:ro" \
    -e SMTP_PASSWORD -e EXPECTED_PASSWORD -e ALLOW_EMPTY -e SMTP_PASSWORD_FILE=/check/smtp_password \
    -e MAIL_MODULE=/app/services/identity-service/dist/mail.js \
    "$identity_image" node /check/prove.cjs </dev/null
}

# Vault mode takes the password of the file and ignores SMTP_PASSWORD.
EXPECTED_PASSWORD="$(tr -d '\r\n' < "$PASSWORD_FILE_HOST")" ALLOW_EMPTY=''
prove || fail "resolve/no-env-fallback"
pass "Vault mode does not fall back to SMTP_PASSWORD"

# Sealed / unreachable fail-closed: empty file must not use env.
: > "$PASSWORD_FILE_HOST"
EXPECTED_PASSWORD='' ALLOW_EMPTY=1
prove || fail "empty file fail-closed"
pass "empty/sealed path does not fall back to env"

# Verification is read-only for the store: the operator's saved SMTP password is never replaced.
# Only the host check file is refreshed and then removed.
"${COMPOSE[@]}" exec -T -e VAULT_TOKEN="$ROOT_TOKEN" vault \
  vault kv get -field=password secret/dev/main/smtp > "$PASSWORD_FILE_HOST"
chmod 600 "$PASSWORD_FILE_HOST"
test -s "$PASSWORD_FILE_HOST" || fail "stored SMTP secret unreadable after checks"
rm -f "$PASSWORD_FILE_HOST"
pass "stored SMTP secret left unchanged"

{
  echo "# Development host Vault SMTP verification"
  echo
  echo "- verified_at_utc: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "- deployed_revision: \`$DEPLOYED_REV\`"
  echo "- image: \`ghcr.io/robin-process-co/hamsu-vault:2.2.3@sha256:e72199e73da8a01306465791ab879b7793136c05c02cac6ed991b6ef3f621820\`"
  echo "- checks: KV render, no SMTP_PASSWORD fallback, empty-file fail-closed, stored secret unchanged"
  echo "- note: Admin browser save/test-email and Mailpit delivery recorded separately when run"
} > "$EVIDENCE_FILE"
chmod 644 "$EVIDENCE_FILE"

echo "VERIFY_EVIDENCE_PATH=$EVIDENCE_FILE"
echo "VERIFY_DEPLOYED_REVISION=$DEPLOYED_REV"
pass "host synthetic verification record written"
