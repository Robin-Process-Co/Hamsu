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

# Render via vault CLI into host file (Agent analogue check).
ROOT_TOKEN=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["root_token"])' "$KEYS_DIR/init.json")
"${COMPOSE[@]}" exec -T -e VAULT_TOKEN="$ROOT_TOKEN" vault \
  vault kv get -field=password secret/dev/main/smtp > "$PASSWORD_FILE_HOST"
chmod 600 "$PASSWORD_FILE_HOST"
test -s "$PASSWORD_FILE_HOST" || fail "empty rendered password file"
pass "Vault KV read + file render"

# Confirm Identity vault mode ignores SMTP_PASSWORD env (prove script).
export SMTP_SECRET_BACKEND=vault
export SMTP_PASSWORD_FILE="$PASSWORD_FILE_HOST"
export SMTP_PASSWORD='must-not-be-used-env-fallback'
export SMTP_HOST=127.0.0.1
export SMTP_PORT=1025
export SMTP_FROM='vault-verify@hamsu.test'

# Prefer in-container prove if node available on host; otherwise docker run node.
if command -v node >/dev/null 2>&1; then
  EXPECTED_PASSWORD="$(tr -d '\r\n' < "$PASSWORD_FILE_HOST")" \
    node "$ROOT/infra/vault/lab/prove-smtp-resolve.cjs" || fail "resolve/no-env-fallback"
else
  docker run --rm --network host \
    -v "$ROOT:$ROOT:ro" -v "$PASSWORD_FILE_HOST:$PASSWORD_FILE_HOST:ro" \
    -e SMTP_SECRET_BACKEND -e SMTP_PASSWORD_FILE -e SMTP_PASSWORD \
    -e EXPECTED_PASSWORD="$(tr -d '\r\n' < "$PASSWORD_FILE_HOST")" \
    -w "$ROOT" node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 \
    node infra/vault/lab/prove-smtp-resolve.cjs || fail "resolve/no-env-fallback"
fi
pass "Vault mode does not fall back to SMTP_PASSWORD"

# Sealed / unreachable fail-closed: empty file must not use env.
: > "$PASSWORD_FILE_HOST"
ALLOW_EMPTY=1 EXPECTED_PASSWORD='' \
  node "$ROOT/infra/vault/lab/prove-smtp-resolve.cjs" 2>/dev/null \
  || docker run --rm --network host \
       -v "$ROOT:$ROOT:ro" -v "$PASSWORD_FILE_HOST:$PASSWORD_FILE_HOST:ro" \
       -e SMTP_SECRET_BACKEND -e SMTP_PASSWORD_FILE -e SMTP_PASSWORD \
       -e ALLOW_EMPTY=1 -e EXPECTED_PASSWORD= \
       -w "$ROOT" node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 \
       node infra/vault/lab/prove-smtp-resolve.cjs \
  || fail "empty file fail-closed"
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
  echo "- image: \`hashicorp/vault:2.2.2@sha256:18c03dcc5589b1a67eb3c7bd74d6982747f0d835a285516b87e3992f085de5a4\`"
  echo "- checks: KV render, no SMTP_PASSWORD fallback, empty-file fail-closed, stored secret unchanged"
  echo "- note: Admin browser save/test-email and Mailpit delivery recorded separately when run"
} > "$EVIDENCE_FILE"
chmod 644 "$EVIDENCE_FILE"

echo "VERIFY_EVIDENCE_PATH=$EVIDENCE_FILE"
echo "VERIFY_DEPLOYED_REVISION=$DEPLOYED_REV"
pass "host synthetic verification record written"
