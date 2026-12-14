#!/usr/bin/env bash
# Development-host Vault SMTP bootstrap (authorized Linux only).
# Idempotent init of file-backend Vault + AppRole + Agent for /opt/hamsu.
# Does NOT enable Admin credential submission (SMTP_SECURE_STORAGE_READY).
set -euo pipefail

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
cd "$ROOT"
COMPOSE=(docker compose -f docker-compose.dev.yml -f docker-compose.vault.yml)
VAULT_IMAGE='hashicorp/vault:2.2.2@sha256:18c03dcc5589b1a67eb3c7bd74d6982747f0d835a285516b87e3992f085de5a4'
STATE_DIR="$ROOT/var/vault"
APPROLE_DIR="$STATE_DIR/approle"
KEYS_DIR="$STATE_DIR/keys"
READINESS_DIR="$ROOT/var/smtp-readiness"
export VAULT_ADDR="${VAULT_ADDR:-http://127.0.0.1:8200}"

mkdir -p "$APPROLE_DIR" "$KEYS_DIR" "$READINESS_DIR"
chmod 700 "$STATE_DIR" "$KEYS_DIR" "$APPROLE_DIR"

echo "vault_smtp_bootstrap: bringing up vault overlay"
"${COMPOSE[@]}" up -d vault

# Publish Vault to host loopback for operator CLI (dev overlay).
if ! curl -fsS --max-time 2 "$VAULT_ADDR/v1/sys/health" >/dev/null 2>&1; then
  # Ensure published port if compose does not expose it — use docker exec path below.
  true
fi

vault_exec() {
  "${COMPOSE[@]}" exec -T vault vault "$@"
}

echo "vault_smtp_bootstrap: waiting for vault process"
for _ in $(seq 1 60); do
  if "${COMPOSE[@]}" exec -T vault vault status -address=http://127.0.0.1:8200 >/tmp/vault-status.txt 2>&1 \
    || true; then
    if grep -qE 'Initialized|Sealed' /tmp/vault-status.txt; then
      break
    fi
  fi
  sleep 2
done

if ! grep -q 'Initialized' /tmp/vault-status.txt 2>/dev/null; then
  echo "vault_smtp_bootstrap: initializing file backend (Shamir 1/1 for development)"
  vault_exec operator init -key-shares=1 -key-threshold=1 -format=json > "$KEYS_DIR/init.json"
  chmod 600 "$KEYS_DIR/init.json"
fi

if [[ -f "$KEYS_DIR/init.json" ]]; then
  UNSEAL=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["unseal_keys_b64"][0])' "$KEYS_DIR/init.json")
  ROOT_TOKEN=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["root_token"])' "$KEYS_DIR/init.json")
else
  echo "vault_smtp_bootstrap: FAIL — missing $KEYS_DIR/init.json for existing Vault volume" >&2
  exit 1
fi

echo "vault_smtp_bootstrap: unseal (non-destructive)"
vault_exec operator unseal "$UNSEAL" >/dev/null || true
export VAULT_TOKEN="$ROOT_TOKEN"

vault_cli() {
  "${COMPOSE[@]}" exec -T -e VAULT_TOKEN="$VAULT_TOKEN" vault vault "$@"
}

vault_cli secrets enable -path=secret kv-v2 >/dev/null 2>&1 || true
vault_cli auth enable approle >/dev/null 2>&1 || true

vault_cli policy write admin-smtp-write - < "$ROOT/infra/vault/policies/admin-smtp-write.hcl"
vault_cli policy write identity-smtp-read - < "$ROOT/infra/vault/policies/identity-smtp-read.hcl"

vault_cli write auth/approle/role/admin-smtp \
  token_policies=admin-smtp-write \
  token_ttl=15m token_max_ttl=1h \
  secret_id_ttl=0 >/dev/null

vault_cli write auth/approle/role/identity-smtp \
  token_policies=identity-smtp-read \
  token_ttl=15m token_max_ttl=1h \
  secret_id_ttl=0 >/dev/null

vault_cli read -field=role_id auth/approle/role/admin-smtp/role-id > "$APPROLE_DIR/admin_role_id"
vault_cli write -field=secret_id -f auth/approle/role/admin-smtp/secret-id > "$APPROLE_DIR/admin_secret_id"
vault_cli read -field=role_id auth/approle/role/identity-smtp/role-id > "$APPROLE_DIR/identity_role_id"
vault_cli write -field=secret_id -f auth/approle/role/identity-smtp/secret-id > "$APPROLE_DIR/identity_secret_id"
chmod 600 "$APPROLE_DIR"/*

# Agent AppRole mount expected by compose
cp "$APPROLE_DIR/identity_role_id" "$APPROLE_DIR/role_id"
cp "$APPROLE_DIR/identity_secret_id" "$APPROLE_DIR/secret_id"

"${COMPOSE[@]}" up -d vault-agent-identity

# Seed a synthetic password for verification only (not a real provider secret).
SYNTH='dev-synthetic-smtp-password-not-real'
vault_cli kv put secret/dev/main/smtp password="$SYNTH" >/dev/null

echo "vault_smtp_bootstrap: PASS"
echo "vault_smtp_bootstrap: AppRole files under $APPROLE_DIR (mode 600)"
echo "vault_smtp_bootstrap: recovery material under $KEYS_DIR (offline backup required)"
echo "vault_smtp_bootstrap: SMTP_SECURE_STORAGE_READY remains unset until verify + enable-ready"
unset VAULT_TOKEN
