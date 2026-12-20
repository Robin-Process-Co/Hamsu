#!/usr/bin/env bash
# Admin runtime provisioning (D-139, D-141, D-142, D-144 amendment). Authorized Linux host only.
#
# Idempotent. After this runs once, Finnotech onboarding needs Admin configuration only:
#   1. Finnotech runtime directory: owner root, 0750; Admin writes settings 0640 / secret 0600,
#      identity mounts it read-only (docker-compose.dev.yml).
#   2. Keycloak hamsu-admin: confidential client hamsu-admin-kyc-command (client credentials only,
#      audience hamsu-identity-kyc-command). Keycloak generates the secret; it goes straight into
#      Vault KV secret/dev/admin/kyc-command and is never printed or written to disk here.
#   3. Identity database: least-privilege read role (infra/postgres/identity-read-role.sql). Its URL
#      goes into Vault KV secret/dev/admin/identity-read.
#   4. Vault policy admin-runtime-read + AppRole admin-runtime; vault-agent-admin renders both
#      values (0400) into a volume mounted read-only into admin-panel.
#
# Options: --rotate-kyc-secret (regenerate in Keycloak, then Vault), --rotate-read-password.
# Every container entry point is overridable for isolated verification:
#   KC_EXEC, VAULT_EXEC, PG_EXEC, AGENT_START, RUNTIME_DIR, APPROLE_DIR, READ_DB_HOST.
set -euo pipefail

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
COMPOSE="docker compose -f $ROOT/docker-compose.dev.yml -f $ROOT/docker-compose.vault.yml"
KC_EXEC="${KC_EXEC:-$COMPOSE exec -T keycloak-admin}"
VAULT_EXEC="${VAULT_EXEC:-$COMPOSE exec -T -e VAULT_ADDR=http://127.0.0.1:8200 vault}"
PG_EXEC="${PG_EXEC:-$COMPOSE exec -T postgres}"
AGENT_START="${AGENT_START:-$COMPOSE up -d --force-recreate vault-agent-admin}"
RUNTIME_DIR="${RUNTIME_DIR:-$ROOT/infra/runtime/finnotech}"
APPROLE_DIR="${APPROLE_DIR:-$ROOT/var/vault/approle}"
POLICY_FILE="${POLICY_FILE:-$ROOT/infra/vault/policies/admin-runtime-read.hcl}"
READ_ROLE_SQL="${READ_ROLE_SQL:-$ROOT/infra/postgres/identity-read-role.sql}"
READ_ROLE="${READ_ROLE:-hamsu_identity_read}"
READ_DB_HOST="${READ_DB_HOST:-postgres}"
READ_DB_NAME="${READ_DB_NAME:-identity}"
PG_USER="${PG_USER:-hamsu}"
REALM="hamsu-admin"
CLIENT_ID="hamsu-admin-kyc-command"
AUDIENCE="hamsu-identity-kyc-command"

ROTATE_KYC=0
ROTATE_READ=0
for arg in "$@"; do
  case "$arg" in
    --rotate-kyc-secret) ROTATE_KYC=1 ;;
    --rotate-read-password) ROTATE_READ=1 ;;
    *) echo "admin_runtime_provision: unknown option $arg" >&2; exit 2 ;;
  esac
done

log() { echo "admin_runtime_provision: $*"; }
fail() { echo "admin_runtime_provision: FAIL — $*" >&2; exit 1; }

# Root token: VAULT_TOKEN from the environment, else the development init file. Never printed.
if [[ -z "${VAULT_TOKEN:-}" ]]; then
  INIT="$ROOT/var/vault/keys/init.json"
  [[ -r "$INIT" ]] || fail "VAULT_TOKEN unset and $INIT unreadable"
  VAULT_TOKEN=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["root_token"])' "$INIT")
fi
vault_cli() { $VAULT_EXEC env VAULT_TOKEN="$VAULT_TOKEN" vault "$@"; }
kcadm() { $KC_EXEC /opt/keycloak/bin/kcadm.sh "$@"; }

# ---- 1. Finnotech runtime directory -------------------------------------------------------
mkdir -p "$RUNTIME_DIR"
chown 0:0 "$RUNTIME_DIR"
chmod 0750 "$RUNTIME_DIR"
for f in settings.json:640 client-secret:600; do
  name=${f%%:*}; want=${f##*:}
  if [[ -e "$RUNTIME_DIR/$name" ]]; then
    have=$(stat -c %a "$RUNTIME_DIR/$name")
    [[ "$have" == "$want" ]] || fail "$name mode $have, expected $want (Admin rewrites it on the next save)"
  fi
done
log "finnotech_runtime_dir=ok mode=$(stat -c %a "$RUNTIME_DIR")"

# ---- 2. Keycloak command client ------------------------------------------------------------
$KC_EXEC sh -c '/opt/keycloak/bin/kcadm.sh config credentials --server http://localhost:8080 --realm master \
  --user "${KC_BOOTSTRAP_ADMIN_USERNAME:-$KEYCLOAK_ADMIN}" --password "${KC_BOOTSTRAP_ADMIN_PASSWORD:-$KEYCLOAK_ADMIN_PASSWORD}"' >/dev/null \
  || fail "keycloak admin login"
KID=$(kcadm get clients -r "$REALM" -q clientId="$CLIENT_ID" --fields id --format csv --noquotes | tr -d '\r')
created=0
if [[ -z "$KID" ]]; then
  kcadm create clients -r "$REALM" -s clientId="$CLIENT_ID" -s enabled=true -s publicClient=false \
    -s clientAuthenticatorType=client-secret -s serviceAccountsEnabled=true -s standardFlowEnabled=false \
    -s implicitFlowEnabled=false -s directAccessGrantsEnabled=false -s fullScopeAllowed=false \
    -s 'attributes."access.token.lifespan"=60' >/dev/null
  KID=$(kcadm get clients -r "$REALM" -q clientId="$CLIENT_ID" --fields id --format csv --noquotes | tr -d '\r')
  created=1
fi
[[ -n "$KID" ]] || fail "client $CLIENT_ID not found after create"
# Enforce the documented shape on an existing client as well.
kcadm update "clients/$KID" -r "$REALM" -s enabled=true -s publicClient=false -s serviceAccountsEnabled=true \
  -s standardFlowEnabled=false -s implicitFlowEnabled=false -s directAccessGrantsEnabled=false >/dev/null
if ! kcadm get "clients/$KID/protocol-mappers/models" -r "$REALM" --fields name --format csv --noquotes | grep -qx kyc-command-audience; then
  kcadm create "clients/$KID/protocol-mappers/models" -r "$REALM" -s name=kyc-command-audience -s protocol=openid-connect \
    -s protocolMapper=oidc-audience-mapper -s "config.\"included.custom.audience\"=$AUDIENCE" \
    -s 'config."access.token.claim"=true' -s 'config."id.token.claim"=false' >/dev/null
fi
log "keycloak_client=$CLIENT_ID created=$created audience=$AUDIENCE"

vault_cli secrets enable -path=secret kv-v2 >/dev/null 2>&1 || true
vault_cli auth enable approle >/dev/null 2>&1 || true
has_kyc=0
vault_cli kv get -field=client_secret secret/dev/admin/kyc-command >/dev/null 2>&1 && has_kyc=1
if [[ "$created" == 1 || "$ROTATE_KYC" == 1 || "$has_kyc" == 0 ]]; then
  if [[ "$created" == 0 ]]; then kcadm create "clients/$KID/client-secret" -r "$REALM" >/dev/null; fi
  # Keycloak → Vault through a pipe: the secret never lands in a variable, file or log here.
  kcadm get "clients/$KID/client-secret" -r "$REALM" --fields value --format csv --noquotes | tr -d '\r\n' \
    | vault_cli kv put secret/dev/admin/kyc-command client_secret=- >/dev/null
  log "kyc_command_secret=stored_in_vault rotated=$([[ $created == 1 ]] && echo initial || echo yes)"
else
  log "kyc_command_secret=unchanged"
fi

# ---- 3. Identity read role ------------------------------------------------------------------
has_read=0
vault_cli kv get -field=url secret/dev/admin/identity-read >/dev/null 2>&1 && has_read=1
password=""
if [[ "$has_read" == 0 || "$ROTATE_READ" == 1 ]]; then
  password=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
fi
$PG_EXEC psql -q -v ON_ERROR_STOP=1 -U "$PG_USER" -d "$READ_DB_NAME" -v read_role="$READ_ROLE" -v read_password="$password" \
  -f - <"$READ_ROLE_SQL" >/dev/null || fail "identity read role grants (is the identity schema at V9?)"
if [[ -n "$password" ]]; then
  printf 'postgres://%s:%s@%s:5432/%s' "$READ_ROLE" "$password" "$READ_DB_HOST" "$READ_DB_NAME" \
    | vault_cli kv put secret/dev/admin/identity-read url=- >/dev/null
  log "identity_read_role=$READ_ROLE password=rotated_into_vault"
else
  log "identity_read_role=$READ_ROLE grants=reapplied password=unchanged"
fi
unset password

# ---- 4. Vault policy, AppRole and Agent ------------------------------------------------------
vault_cli policy write admin-runtime-read - <"$POLICY_FILE" >/dev/null
vault_cli write auth/approle/role/admin-runtime token_policies=admin-runtime-read \
  token_ttl=15m token_max_ttl=1h secret_id_ttl=0 >/dev/null
mkdir -p "$APPROLE_DIR"
umask 077
vault_cli read -field=role_id auth/approle/role/admin-runtime/role-id >"$APPROLE_DIR/admin_runtime_role_id"
if [[ ! -s "$APPROLE_DIR/admin_runtime_secret_id" ]]; then
  vault_cli write -field=secret_id -f auth/approle/role/admin-runtime/secret-id >"$APPROLE_DIR/admin_runtime_secret_id"
fi
chmod 0600 "$APPROLE_DIR/admin_runtime_role_id" "$APPROLE_DIR/admin_runtime_secret_id"
$AGENT_START >/dev/null
log "vault_agent_admin=started policy=admin-runtime-read"
log "PASS (restart admin-panel to pick up the read connection on first provisioning)"
unset VAULT_TOKEN
