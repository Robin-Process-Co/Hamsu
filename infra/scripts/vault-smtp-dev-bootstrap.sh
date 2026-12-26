#!/usr/bin/env bash
# Development-host Vault SMTP bootstrap (authorized Linux only).
# Idempotent init of file-backend Vault + AppRole + Agent for /opt/hamsu.
# Does NOT enable Admin credential submission (SMTP_SECURE_STORAGE_READY).
set -euo pipefail

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
cd "$ROOT"
compose_files="$(HAMSU_ROOT="$ROOT" bash "$ROOT/infra/scripts/compose-files.sh")"
read -ra COMPOSE <<<"$compose_files"
STATE_DIR="$ROOT/var/vault"
APPROLE_DIR="$STATE_DIR/approle"
KEYS_DIR="$STATE_DIR/keys"
READINESS_DIR="$ROOT/var/smtp-readiness"
export VAULT_ADDR="${VAULT_ADDR:-http://127.0.0.1:8200}"

mkdir -p "$APPROLE_DIR" "$KEYS_DIR" "$READINESS_DIR"
chmod 700 "$STATE_DIR" "$KEYS_DIR" "$APPROLE_DIR"

echo "vault_smtp_bootstrap: ensuring disable_mlock=true in host config"
python3 - <<'PY'
from pathlib import Path
p = Path("infra/vault/config.hcl")
text = p.read_text(encoding="utf-8")
if "disable_mlock = true" not in text:
    text = text.replace("disable_mlock = false", "disable_mlock = true")
if "disable_mlock = true" not in text:
    text = "ui = true\ndisable_mlock = true\n" + text
p.write_text(text, encoding="utf-8")
print("vault_config_head=")
print("\n".join(p.read_text(encoding="utf-8").splitlines()[:8]))
PY

echo "vault_smtp_bootstrap: bringing up vault overlay (force-recreate)"
"${COMPOSE[@]}" stop vault-agent-identity vault >/dev/null 2>&1 || true
"${COMPOSE[@]}" rm -fs vault-agent-identity vault >/dev/null 2>&1 || true
# Remove any leftover containers from prior compose project names that may still hold :8200.
docker ps -aq --filter "name=vault" | xargs -r docker rm -f >/dev/null 2>&1 || true
# Ensure project-prefixed volume exists and is writable (compose project name = hamsu-dev).
project="$("${COMPOSE[@]}" config --format json 2>/dev/null | python3 -c 'import json,sys; print(json.load(sys.stdin).get("name") or "hamsu-dev")' 2>/dev/null || echo hamsu-dev)"
vol="${project}_vault-data"
docker volume create "$vol" >/dev/null 2>&1 || true
docker run --rm -v "${vol}:/vault/data" alpine:3.22 \
  sh -c "mkdir -p /vault/data && chmod -R a+rwX /vault/data" \
  >/dev/null
echo "vault_smtp_bootstrap: vault-data volume prepared ($vol)"
"${COMPOSE[@]}" up -d --force-recreate --no-deps vault

vault_exec() {
  "${COMPOSE[@]}" exec -T -e VAULT_ADDR=http://127.0.0.1:8200 vault vault "$@"
}

echo "vault_smtp_bootstrap: waiting for vault listener"
ready=0
for _ in $(seq 1 90); do
  if curl -fsS --max-time 2 "$VAULT_ADDR/v1/sys/health?standbyok=true&uninitcode=200&sealedcode=200" >/dev/null 2>&1 \
    || curl -fsS --max-time 2 "$VAULT_ADDR/v1/sys/health?standbyok=true" >/dev/null 2>&1 \
    || curl -sS --max-time 2 -o /tmp/vault-health.json -w "%{http_code}" "$VAULT_ADDR/v1/sys/health" | grep -qE '200|429|472|473|501|503'; then
    ready=1
    break
  fi
  # Fallback: container exec status
  if vault_exec status >/tmp/vault-status.txt 2>&1 || true; then
    if grep -qE 'Initialized|Sealed|Error checking seal' /tmp/vault-status.txt; then
      ready=1
      break
    fi
  fi
  sleep 2
done
if [[ "$ready" != "1" ]]; then
  echo "vault_smtp_bootstrap: FAIL — vault did not become reachable" >&2
  "${COMPOSE[@]}" ps vault || true
  "${COMPOSE[@]}" logs --tail=80 vault || true
  exit 1
fi

vault_exec status >/tmp/vault-status.txt 2>&1 || true
echo "vault_smtp_bootstrap: status_snapshot=$(tr '\n' ' ' </tmp/vault-status.txt | head -c 240)"

initialized=0
if grep -qiE 'Initialized[[:space:]]+true' /tmp/vault-status.txt; then
  initialized=1
fi

if [[ "$initialized" != "1" ]]; then
  echo "vault_smtp_bootstrap: initializing file backend (Shamir 1/1 for development)"
  if ! vault_exec operator init -key-shares=1 -key-threshold=1 -format=json >"$KEYS_DIR/init.json" 2>"$KEYS_DIR/init.err"; then
    echo "vault_smtp_bootstrap: FAIL — operator init" >&2
    cat "$KEYS_DIR/init.err" >&2 || true
    "${COMPOSE[@]}" logs --tail=80 vault || true
    exit 1
  fi
  chmod 600 "$KEYS_DIR/init.json"
fi

if [[ ! -f "$KEYS_DIR/init.json" ]]; then
  echo "vault_smtp_bootstrap: FAIL — missing $KEYS_DIR/init.json for existing Vault volume" >&2
  exit 1
fi

UNSEAL=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["unseal_keys_b64"][0])' "$KEYS_DIR/init.json")
ROOT_TOKEN=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["root_token"])' "$KEYS_DIR/init.json")

echo "vault_smtp_bootstrap: unseal (non-destructive)"
vault_exec operator unseal "$UNSEAL" >/dev/null || true

vault_cli() {
  "${COMPOSE[@]}" exec -T \
    -e VAULT_ADDR=http://127.0.0.1:8200 \
    -e VAULT_TOKEN="$ROOT_TOKEN" \
    vault vault "$@"
}

vault_cli secrets enable -path=secret kv-v2 >/dev/null 2>&1 || true
vault_cli auth enable approle >/dev/null 2>&1 || true

vault_cli policy write admin-smtp-write - <"$ROOT/infra/vault/policies/admin-smtp-write.hcl"
vault_cli policy write identity-smtp-read - <"$ROOT/infra/vault/policies/identity-smtp-read.hcl"

vault_cli write auth/approle/role/admin-smtp \
  token_policies=admin-smtp-write \
  token_ttl=15m token_max_ttl=1h \
  secret_id_ttl=0 >/dev/null

vault_cli write auth/approle/role/identity-smtp \
  token_policies=identity-smtp-read \
  token_ttl=15m token_max_ttl=1h \
  secret_id_ttl=0 >/dev/null

vault_cli read -field=role_id auth/approle/role/admin-smtp/role-id >"$APPROLE_DIR/admin_role_id"
vault_cli write -field=secret_id -f auth/approle/role/admin-smtp/secret-id >"$APPROLE_DIR/admin_secret_id"
vault_cli read -field=role_id auth/approle/role/identity-smtp/role-id >"$APPROLE_DIR/identity_role_id"
vault_cli write -field=secret_id -f auth/approle/role/identity-smtp/secret-id >"$APPROLE_DIR/identity_secret_id"

cp "$APPROLE_DIR/identity_role_id" "$APPROLE_DIR/role_id"
cp "$APPROLE_DIR/identity_secret_id" "$APPROLE_DIR/secret_id"
# Agent / Admin containers must be able to read AppRole files (dir traversable, files readable).
# Do not world-write. Values are role identifiers, not SMTP passwords.
chmod 755 "$APPROLE_DIR"
chmod 644 "$APPROLE_DIR"/*

"${COMPOSE[@]}" up -d vault-agent-identity

# Seed a synthetic value only on a store that has never held one. Every deploy runs this
# script, and the operator's saved SMTP password (Admin → تنظیمات ایمیل) must survive it.
if vault_cli kv metadata get secret/dev/main/smtp >/dev/null 2>&1; then
  echo "vault_smtp_bootstrap: existing SMTP secret kept (not overwritten)"
else
  SYNTH='dev-synthetic-smtp-password-not-real'
  vault_cli kv put secret/dev/main/smtp password="$SYNTH" >/dev/null
  echo "vault_smtp_bootstrap: synthetic SMTP secret seeded on an empty store"
fi

echo "vault_smtp_bootstrap: PASS"
echo "vault_smtp_bootstrap: AppRole files under $APPROLE_DIR (mode 600)"
echo "vault_smtp_bootstrap: recovery material under $KEYS_DIR (offline backup required)"
echo "vault_smtp_bootstrap: SMTP_SECURE_STORAGE_READY remains unset until verify + enable-ready"
unset ROOT_TOKEN UNSEAL
