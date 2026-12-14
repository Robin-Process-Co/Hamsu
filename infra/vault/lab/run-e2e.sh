#!/usr/bin/env bash
# Isolated Vault SMTP lab — synthetic credentials only (CI / authorized Linux).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
COMPOSE=(docker compose -f "$ROOT/infra/vault/lab/docker-compose.vault-smtp-lab.yml")
WORKDIR="${RUNNER_TEMP:-${TMPDIR:-/tmp}}/hamsu-vault-smtp-lab-$$"
mkdir -p "$WORKDIR"
PASSWORD_FILE="$WORKDIR/smtp_password"
EVIDENCE="$WORKDIR/evidence.log"
export VAULT_ADDR="${VAULT_ADDR:-http://127.0.0.1:18200}"
export VAULT_TOKEN="${VAULT_TOKEN:-lab-root-not-for-prod}"
SYNTHETIC_PASSWORD='lab-synthetic-smtp-password-not-real'
ROTATED_PASSWORD='lab-rotated-smtp-password-not-real'
VAULT_IMAGE='hashicorp/vault:2.2.2@sha256:18c03dcc5589b1a67eb3c7bd74d6982747f0d835a285516b87e3992f085de5a4'

log() { echo "$*" | tee -a "$EVIDENCE" >&2; }
pass() { log "PASS: $*"; }
fail() { log "FAIL: $*"; exit 1; }

cleanup() { "${COMPOSE[@]}" down -v >/dev/null 2>&1 || true; }
trap cleanup EXIT

log "evidence_dir=$WORKDIR"
"${COMPOSE[@]}" up -d
for _ in $(seq 1 60); do
  curl -fsS "$VAULT_ADDR/v1/sys/health" >/dev/null 2>&1 && break
  sleep 1
done
curl -fsS "$VAULT_ADDR/v1/sys/health" >/dev/null || fail "vault health"
curl -fsS "http://127.0.0.1:18025/api/v1/info" >/dev/null || fail "mailpit health"

vault() {
  docker run --rm --network host \
    -e VAULT_ADDR -e VAULT_TOKEN \
    "$VAULT_IMAGE" "$@"
}

vault secrets enable -path=secret kv-v2 >/dev/null 2>&1 || true
vault kv put secret/dev/main/smtp password="$SYNTHETIC_PASSWORD" >/dev/null
vault kv get -field=password secret/dev/main/smtp > "$PASSWORD_FILE"
test "$(tr -d '\r\n' < "$PASSWORD_FILE")" = "$SYNTHETIC_PASSWORD" || fail "password file mismatch"
log "password_file_bytes=$(wc -c < "$PASSWORD_FILE" | tr -d ' ')"
pass "Vault KV write + file render (Admin write / Agent analogue)"

export SMTP_SECRET_BACKEND=vault
export SMTP_PASSWORD_FILE="$PASSWORD_FILE"
export SMTP_PASSWORD='must-not-be-used-env-fallback'
export SMTP_HOST=127.0.0.1
export SMTP_PORT=11025
export SMTP_FROM='lab@hamsu.test'
cd "$ROOT"

# identity-service needs its deps for nodemailer/ts-node
if [[ ! -d "$ROOT/node_modules" ]]; then
  (cd "$ROOT" && npm ci)
fi
if [[ ! -d "$ROOT/services/identity-service/node_modules" ]]; then
  (cd "$ROOT/services/identity-service" && npm ci)
fi

EXPECTED_PASSWORD="$SYNTHETIC_PASSWORD" node "$ROOT/infra/vault/lab/prove-smtp-resolve.cjs" || fail "resolve"
pass "Vault backend ignores SMTP_PASSWORD env"

EXPECTED_PASSWORD="$SYNTHETIC_PASSWORD" node "$ROOT/infra/vault/lab/prove-smtp-send.cjs" || fail "send"
curl -fsS "http://127.0.0.1:18025/api/v1/messages" | grep -q 'lab@hamsu.test\|Hamsu Vault SMTP lab' \
  || fail "mailpit missing message"
pass "synthetic delivery to Mailpit"

vault kv put secret/dev/main/smtp password="$ROTATED_PASSWORD" >/dev/null
vault kv get -field=password secret/dev/main/smtp > "$PASSWORD_FILE"
EXPECTED_PASSWORD="$ROTATED_PASSWORD" node "$ROOT/infra/vault/lab/prove-smtp-resolve.cjs" || fail "rotation"
pass "rotation reflected in password file"

: > "$PASSWORD_FILE"
ALLOW_EMPTY=1 EXPECTED_PASSWORD='' node "$ROOT/infra/vault/lab/prove-smtp-resolve.cjs" || fail "empty file"
pass "empty file does not fall back to SMTP_PASSWORD"

vault operator seal >/dev/null
if vault kv get -field=password secret/dev/main/smtp >/dev/null 2>&1; then
  fail "kv read while sealed"
fi
pass "sealed Vault refuses KV read"

log "NOTE: vault -dev uses in-memory storage; restart wipes secrets. File-backend unseal restore is a separate host drill."
log "LAB_RESULT=PASS"
log "Admin browser / full AppRole Agent / VPS overlay: NOT VERIFIED in this lab (see HOST_CHANGES_REQUIRING_AUTH.md)"
echo "$WORKDIR"
