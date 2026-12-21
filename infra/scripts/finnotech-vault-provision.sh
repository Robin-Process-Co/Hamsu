#!/usr/bin/env bash
# Finnotech Vault provisioning (TASK 11B, D-139 amendment). Authorized Linux host only. Idempotent.
#
# After this runs, the owner manages Finnotech entirely from Admin; no server step remains.
#   1. Policies admin-finnotech-manage, identity-finnotech-read, identity-finnotech-rotate, scoped
#      to $FINNOTECH_VAULT_PATH (default dev/main/finnotech; another environment uses its own path).
#   2. KV v2 metadata for config and tokens: cas_required=true (every write is check-and-set),
#      max_versions=20 (rollback window). Data is never written here except a legacy migration.
#   3. AppRoles finnotech-admin and finnotech-identity; role/secret IDs go to
#      $APPROLE_DIR/finnotech-{admin,identity}/ (dirs 0700, files 0600). Existing secret IDs are
#      kept unless --rotate-secret-ids; values are never printed.
#   4. Legacy migration: plaintext files from the D-139 file store are imported only when Vault
#      has no bundle yet, verified, then removed. Legacy files next to an existing bundle stop the
#      script (never overwrite blindly).
#   5. Capability check of both AppRoles against the paths (no secret data is read).
#
# Overridable for isolated verification: VAULT_EXEC, APPROLE_DIR, POLICY_DIR, LEGACY_DIR,
# FINNOTECH_VAULT_PATH, VAULT_TOKEN.
set -euo pipefail

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
COMPOSE="docker compose -f $ROOT/docker-compose.dev.yml -f $ROOT/docker-compose.vault.yml"
VAULT_EXEC="${VAULT_EXEC:-$COMPOSE exec -T -e VAULT_ADDR=http://127.0.0.1:8200 vault}"
APPROLE_DIR="${APPROLE_DIR:-$ROOT/var/vault/approle}"
POLICY_DIR="${POLICY_DIR:-$ROOT/infra/vault/policies}"
LEGACY_DIR="${LEGACY_DIR:-$ROOT/infra/runtime/finnotech}"
PREFIX="${FINNOTECH_VAULT_PATH:-dev/main/finnotech}"

ROTATE=0
for arg in "$@"; do
  case "$arg" in
    --rotate-secret-ids) ROTATE=1 ;;
    *) echo "finnotech_vault_provision: unknown option $arg" >&2; exit 2 ;;
  esac
done

log() { echo "finnotech_vault_provision: $*"; }
fail() { echo "finnotech_vault_provision: FAIL — $*" >&2; exit 1; }

[[ "$PREFIX" =~ ^[a-z0-9_-]+(/[a-z0-9_-]+)*$ ]] || fail "FINNOTECH_VAULT_PATH invalid"

if [[ -z "${VAULT_TOKEN:-}" ]]; then
  INIT="$ROOT/var/vault/keys/init.json"
  [[ -r "$INIT" ]] || fail "VAULT_TOKEN unset and $INIT unreadable"
  VAULT_TOKEN=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["root_token"])' "$INIT")
fi
vault_cli() { $VAULT_EXEC env VAULT_TOKEN="$VAULT_TOKEN" vault "$@"; }

vault_cli status >/dev/null 2>&1 || fail "vault sealed or unreachable"
vault_cli secrets enable -path=secret kv-v2 >/dev/null 2>&1 || true
vault_cli auth enable approle >/dev/null 2>&1 || true

# ---- 1. Policies ---------------------------------------------------------------------------
for policy in admin-finnotech-manage identity-finnotech-read identity-finnotech-rotate; do
  [[ -r "$POLICY_DIR/$policy.hcl" ]] || fail "missing $POLICY_DIR/$policy.hcl"
  sed "s#dev/main/finnotech#$PREFIX#g" "$POLICY_DIR/$policy.hcl" | vault_cli policy write "$policy" - >/dev/null
done
log "policies=written prefix=$PREFIX"

# ---- 2. KV metadata ------------------------------------------------------------------------
for entry in config tokens; do
  vault_cli kv metadata put -cas-required=true -max-versions=20 "secret/$PREFIX/$entry" >/dev/null
done
log "kv_metadata=cas_required max_versions=20"

# ---- 3. AppRoles ---------------------------------------------------------------------------
vault_cli write auth/approle/role/finnotech-admin token_policies=admin-finnotech-manage \
  token_ttl=15m token_max_ttl=1h secret_id_ttl=0 >/dev/null
vault_cli write auth/approle/role/finnotech-identity token_policies=identity-finnotech-read,identity-finnotech-rotate \
  token_ttl=15m token_max_ttl=1h secret_id_ttl=0 >/dev/null
umask 077
for role in admin identity; do
  dir="$APPROLE_DIR/finnotech-$role"
  mkdir -p "$dir"
  chmod 0700 "$dir"
  vault_cli read -field=role_id "auth/approle/role/finnotech-$role/role-id" >"$dir/role_id.next"
  mv -f "$dir/role_id.next" "$dir/role_id"
  if [[ "$ROTATE" == 1 || ! -s "$dir/secret_id" ]]; then
    vault_cli write -field=secret_id -f "auth/approle/role/finnotech-$role/secret-id" >"$dir/secret_id.next"
    mv -f "$dir/secret_id.next" "$dir/secret_id"
    log "approle=finnotech-$role secret_id=issued"
  else
    log "approle=finnotech-$role secret_id=unchanged"
  fi
  chmod 0600 "$dir/role_id" "$dir/secret_id"
done

# ---- 4. Legacy file migration ----------------------------------------------------------------
if [[ -e "$LEGACY_DIR/settings.json" || -e "$LEGACY_DIR/client-secret" ]]; then
  if vault_cli kv get -format=json "secret/$PREFIX/config" >/dev/null 2>&1; then
    fail "legacy Finnotech files exist and Vault already holds a bundle; resolve before re-running (nothing overwritten)"
  fi
  [[ -r "$LEGACY_DIR/settings.json" && -r "$LEGACY_DIR/client-secret" ]] || fail "legacy Finnotech pair incomplete; nothing migrated"
  # The bundle goes from python straight into vault on stdin; it is not written to disk or echoed.
  python3 - "$LEGACY_DIR/settings.json" "$LEGACY_DIR/client-secret" <<'PY' | vault_cli kv put -cas=0 "secret/$PREFIX/config" - >/dev/null
import datetime, json, sys
settings = json.load(open(sys.argv[1]))
secret = open(sys.argv[2]).read().rstrip("\r\n")
services = settings.get("services") if isinstance(settings.get("services"), dict) else {}
print(json.dumps({
    "authMode": "client_credentials",
    "clientId": settings.get("clientId", ""),
    "clientSecret": secret,
    "nid": settings.get("nid", ""),
    "environment": settings.get("environment", ""),
    "accessToken": "", "refreshToken": "", "accessTokenExpiresAt": None, "accessTokenScopes": None,
    "smsFrom": settings.get("smsFrom", ""), "templateId": settings.get("templateId", ""),
    "services": {k: v is True for k, v in services.items()},
    "credentialVersion": int(settings.get("credentialVersion") or 0) + 1,
    "updatedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
    "updatedBy": "migration", "operation": "migrate", "restoredFrom": None,
}))
PY
  migrated_id=$(vault_cli kv get -field=clientId "secret/$PREFIX/config")
  legacy_id=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("clientId",""))' "$LEGACY_DIR/settings.json")
  [[ "$migrated_id" == "$legacy_id" ]] || fail "migration verification failed; legacy files kept"
  shred -u "$LEGACY_DIR/client-secret" 2>/dev/null || rm -f "$LEGACY_DIR/client-secret"
  rm -f "$LEGACY_DIR/settings.json" "$LEGACY_DIR/settings.json.next" "$LEGACY_DIR/client-secret.next"
  log "legacy_migration=imported_verified_plaintext_removed"
else
  log "legacy_migration=none"
fi

# ---- 5. Capability check ---------------------------------------------------------------------
check_caps() {
  local role=$1 path=$2 want=$3 token caps
  # IDs go in on stdin (printf is a builtin), so they never appear in a process list.
  token=$(printf '{"role_id":"%s","secret_id":"%s"}' "$(cat "$APPROLE_DIR/finnotech-$role/role_id")" \
    "$(cat "$APPROLE_DIR/finnotech-$role/secret_id")" | vault_cli write -field=token auth/approle/login -)
  caps=$(vault_cli token capabilities "$token" "secret/data/$PREFIX/$path" | tr -d '\r')
  vault_cli token revoke "$token" >/dev/null 2>&1 || true
  [[ "$caps" == "$want" ]] || fail "finnotech-$role on $path: capabilities [$caps], expected [$want]"
}
check_caps admin config "create, read, update"
check_caps admin tokens "create, read, update"
check_caps identity config "read"
check_caps identity tokens "create, read, update"
log "capabilities=verified"
log "PASS (recreate admin-panel and identity-service to mount new AppRole files on first provisioning)"
unset VAULT_TOKEN
