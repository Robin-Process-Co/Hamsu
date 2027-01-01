#!/usr/bin/env bash
# Admin runtime provisioning (D-139, D-141, D-142, D-144 amendment). Authorized Linux host only.
#
# Idempotent. After this runs once, Finnotech onboarding needs Admin configuration only:
#   1. (Removed in TASK 11B: Finnotech credentials moved to Vault; see finnotech-vault-provision.sh.)
#   2. Keycloak hamsu-admin: confidential client hamsu-admin-kyc-command (client credentials only,
#      audience hamsu-identity-kyc-command). Keycloak generates the secret; it goes straight into
#      Vault KV secret/dev/admin/kyc-command and is never printed or written to disk here.
#   3. Identity database: least-privilege read role (infra/postgres/identity-read-role.sql). Its URL
#      goes into Vault KV secret/dev/admin/identity-read.
#   3b. Admin database: tables and the panel's login (admin-database-provision.sh), URL in
#      secret/dev/admin/database.
#   4. Vault policy admin-runtime-read + AppRole admin-runtime; vault-agent-admin renders the
#      values (0400) into a volume mounted read-only into admin-panel.
#
#   2b. Keycloak hamsu-admin: confidential client hamsu-admin-market-command (same shape, audience
#      hamsu-marketplace-command), secret in Vault KV secret/dev/admin/market-command. Admin to
#      opportunity-service and competition-service only; nothing is shared with the KYC client.
#   2c. The same for config-service: client hamsu-admin-config-command, audience hamsu-config-command,
#      secret/dev/admin/config-command (D-153).
#   2d. The same for notification-service: client hamsu-admin-notification-command, audience
#      hamsu-notification-command, secret/dev/admin/notification-command (D-161, D-173).
#
#   2e. The same for the financial calls of D-205 and D-005, one client per audience, none in place of another:
#      hamsu-admin-competition-finance-command, hamsu-admin-contract-finance-read, hamsu-admin-contract-command.
#      A client alone opens nothing: a service accepts it only where its own settings name it (stage file).
#
# Options: --rotate-kyc-secret / --rotate-market-secret / --rotate-config-secret /
#          --rotate-notification-secret / --rotate-finance-secrets (all three of 2e) (regenerate in Keycloak, then Vault),
#          --rotate-read-password, --rotate-admin-db-password (recreate admin-panel after either).
# Every container entry point is overridable for isolated verification:
#   KC_EXEC, VAULT_EXEC, PG_EXEC, AGENT_START, APPROLE_DIR, READ_DB_HOST.
set -euo pipefail

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
COMPOSE="$(HAMSU_ROOT="$ROOT" bash "$(dirname "${BASH_SOURCE[0]}")/compose-files.sh")"
KC_EXEC="${KC_EXEC:-$COMPOSE exec -T keycloak-admin}"
VAULT_EXEC="${VAULT_EXEC:-$COMPOSE exec -T -e VAULT_ADDR=http://127.0.0.1:8200 vault}"
PG_EXEC="${PG_EXEC:-$COMPOSE exec -T postgres}"
AGENT_START="${AGENT_START:-$COMPOSE up -d --force-recreate vault-agent-admin}"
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
MARKET_CLIENT_ID="hamsu-admin-market-command"
MARKET_AUDIENCE="hamsu-marketplace-command"

ROTATE_KYC=0
ROTATE_READ=0
ROTATE_MARKET=0
ROTATE_CONFIG=0
ROTATE_NOTIFICATION=0
ROTATE_FINANCE=0
ROTATE_ADMIN_DB=0
for arg in "$@"; do
  case "$arg" in
    --rotate-kyc-secret) ROTATE_KYC=1 ;;
    --rotate-read-password) ROTATE_READ=1 ;;
    --rotate-market-secret) ROTATE_MARKET=1 ;;
    --rotate-config-secret) ROTATE_CONFIG=1 ;;
    --rotate-notification-secret) ROTATE_NOTIFICATION=1 ;;
    --rotate-finance-secrets) ROTATE_FINANCE=1 ;;
    --rotate-admin-db-password) ROTATE_ADMIN_DB=1 ;;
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

# ---- 2. Keycloak command clients -----------------------------------------------------------
$KC_EXEC sh -c '/opt/keycloak/bin/kcadm.sh config credentials --server http://localhost:8080 --realm master \
  --user "${KC_BOOTSTRAP_ADMIN_USERNAME:-$KEYCLOAK_ADMIN}" --password "${KC_BOOTSTRAP_ADMIN_PASSWORD:-$KEYCLOAK_ADMIN_PASSWORD}"' >/dev/null \
  || fail "keycloak admin login"
vault_cli secrets enable -path=secret kv-v2 >/dev/null 2>&1 || true
vault_cli auth enable approle >/dev/null 2>&1 || true

# One dedicated confidential client per command API (D-141 pattern): client credentials only,
# its own audience mapper, and a Keycloak-generated secret piped straight into its own Vault path.
# Arguments: client id, audience, mapper name, Vault KV path, rotate flag, log label.
provision_command_client() {
  local client_id="$1" audience="$2" mapper="$3" kv_path="$4" rotate="$5" label="$6"
  local kid created=0 has_secret=0
  kid=$(kcadm get clients -r "$REALM" -q clientId="$client_id" --fields id --format csv --noquotes | tr -d '\r')
  if [[ -z "$kid" ]]; then
    kcadm create clients -r "$REALM" -s clientId="$client_id" -s enabled=true -s publicClient=false \
      -s clientAuthenticatorType=client-secret -s serviceAccountsEnabled=true -s standardFlowEnabled=false \
      -s implicitFlowEnabled=false -s directAccessGrantsEnabled=false -s fullScopeAllowed=false \
      -s 'attributes."access.token.lifespan"=60' >/dev/null
    kid=$(kcadm get clients -r "$REALM" -q clientId="$client_id" --fields id --format csv --noquotes | tr -d '\r')
    created=1
  fi
  [[ -n "$kid" ]] || fail "client $client_id not found after create"
  # Enforce the documented shape on an existing client as well.
  kcadm update "clients/$kid" -r "$REALM" -s enabled=true -s publicClient=false -s serviceAccountsEnabled=true \
    -s standardFlowEnabled=false -s implicitFlowEnabled=false -s directAccessGrantsEnabled=false >/dev/null
  if ! kcadm get "clients/$kid/protocol-mappers/models" -r "$REALM" --fields name --format csv --noquotes | grep -qx "$mapper"; then
    kcadm create "clients/$kid/protocol-mappers/models" -r "$REALM" -s name="$mapper" -s protocol=openid-connect \
      -s protocolMapper=oidc-audience-mapper -s "config.\"included.custom.audience\"=$audience" \
      -s 'config."access.token.claim"=true' -s 'config."id.token.claim"=false' >/dev/null
  fi
  log "keycloak_client=$client_id created=$created audience=$audience"

  vault_cli kv get -field=client_secret "$kv_path" >/dev/null 2>&1 && has_secret=1
  if [[ "$created" == 1 || "$rotate" == 1 || "$has_secret" == 0 ]]; then
    if [[ "$created" == 0 ]]; then kcadm create "clients/$kid/client-secret" -r "$REALM" >/dev/null; fi
    # Keycloak → Vault through a pipe: the secret never lands in a variable, file or log here.
    kcadm get "clients/$kid/client-secret" -r "$REALM" --fields value --format csv --noquotes | tr -d '\r\n' \
      | vault_cli kv put "$kv_path" client_secret=- >/dev/null
    log "${label}_secret=stored_in_vault rotated=$([[ $created == 1 ]] && echo initial || echo yes)"
  else
    log "${label}_secret=unchanged"
  fi
}

provision_command_client "$CLIENT_ID" "$AUDIENCE" kyc-command-audience secret/dev/admin/kyc-command "$ROTATE_KYC" kyc_command
provision_command_client "$MARKET_CLIENT_ID" "$MARKET_AUDIENCE" market-command-audience secret/dev/admin/market-command \
  "$ROTATE_MARKET" market_command
provision_command_client hamsu-admin-config-command hamsu-config-command config-command-audience secret/dev/admin/config-command \
  "$ROTATE_CONFIG" config_command
provision_command_client hamsu-admin-notification-command hamsu-notification-command notification-command-audience \
  secret/dev/admin/notification-command "$ROTATE_NOTIFICATION" notification_command
for name in competition-finance-command contract-finance-read contract-command; do
  provision_command_client "hamsu-admin-$name" "hamsu-$name" "$name-audience" "secret/dev/admin/$name" "$ROTATE_FINANCE" "${name//-/_}"
done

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

# ---- 3b. The panel's own database -------------------------------------------------------------
admin_db_options=()
[[ "$ROTATE_ADMIN_DB" == 0 ]] || admin_db_options=(--rotate)
VAULT_TOKEN="$VAULT_TOKEN" bash "$(dirname "$0")/admin-database-provision.sh" "${admin_db_options[@]}" </dev/null \
  || fail "Admin database"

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
