#!/usr/bin/env bash
# Admin identity clients of the Admin Panel (Decision D-164, phase P1). Authorized Linux host only. Idempotent.
#
#   1. Realm hamsu-admin: fine-grained admin permissions, temporary lockout after five failures,
#      single-use TOTP codes, password policy, admin events without representations.
#   2. hamsu-admin-idp-reader: reads users, the super_admin holders and admin events. No write.
#   3. hamsu-admin-singleton-setup: view, manage and reset-password on the one Super Admin account
#      and on nothing else. Its `manage` permission includes disabling and deleting that account, so
#      the client is enabled only while the account has no authenticator, that is during setup. It is
#      closed again by the next run; D-131 recovery opens it. A closed client gets no token.
#   4. Both secrets go from Keycloak straight into Vault. admin-runtime-provision.sh, which runs
#      afterwards, delivers them to admin-panel as files.
#
# They replace the master-realm administrator in admin-panel. Run after admin-idp-bootstrap.sh: exactly
# one super_admin holder must exist. No user, role assignment of a person, password or grant is
# touched, and no secret is printed. Options: --rotate-secrets; --check reads whether
# this realm can be provisioned and changes nothing.
# Overridable for isolated verification: KC_EXEC, VAULT_EXEC, VAULT_TOKEN.
set -euo pipefail

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
COMPOSE="docker compose -f $ROOT/docker-compose.dev.yml -f $ROOT/docker-compose.vault.yml"
KC_EXEC="${KC_EXEC:-$COMPOSE exec -T keycloak-admin}"
VAULT_EXEC="${VAULT_EXEC:-$COMPOSE exec -T -e VAULT_ADDR=http://127.0.0.1:8200 vault}"
REALM="hamsu-admin"
READER="hamsu-admin-idp-reader"
SETUP="hamsu-admin-singleton-setup"
ROTATE=0
CHECK=0
case "${1:-}" in
  "") ;;
  --rotate-secrets) ROTATE=1 ;;
  --check) CHECK=1 ;;
  *) echo "admin_idp_clients: unknown option $1" >&2; exit 2 ;;
esac

log() { echo "admin_idp_clients: $*"; }
fail() { echo "admin_idp_clients: FAIL — $*" >&2; exit 1; }

if [[ "$CHECK" == 0 && -z "${VAULT_TOKEN:-}" ]]; then
  INIT="$ROOT/var/vault/keys/init.json"
  [[ -r "$INIT" ]] || fail "VAULT_TOKEN unset and $INIT unreadable"
  VAULT_TOKEN=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["root_token"])' "$INIT")
fi
vault_cli() { $VAULT_EXEC env VAULT_TOKEN="$VAULT_TOKEN" vault "$@"; }
kcadm() { $KC_EXEC /opt/keycloak/bin/kcadm.sh "$@"; }
# First id of a Keycloak list filtered on one exact field. Arguments: resource, field, value.
id_of() {
  kcadm get "$1" -r "$REALM" --fields "id,$2" --format csv --noquotes --limit 1000 | tr -d '\r' \
    | awk -F, -v want="$3" '$2 == want && !seen++ { print $1 }'
}

# The container holds the administrator's password. After a release that was cut while the password changed
# (runtime-secrets.py), .env is ahead of it, and this check must not keep the next release from repairing that.
sign_in() {
  local name
  $KC_EXEC sh -c 'KC_CLI_PASSWORD="${KC_BOOTSTRAP_ADMIN_PASSWORD:-$KEYCLOAK_ADMIN_PASSWORD}" /opt/keycloak/bin/kcadm.sh config credentials \
    --server http://localhost:8080 --realm master --user "${KC_BOOTSTRAP_ADMIN_USERNAME:-$KEYCLOAK_ADMIN}"' >/dev/null 2>&1 </dev/null && return 0
  [[ -r "$ROOT/.env" ]] || return 1
  for name in KEYCLOAK_ADMIN_ADMIN_PASSWORD KEYCLOAK_ADMIN_ADMIN_PASSWORD_NEXT; do
    { sed -n "s/^$name=//p" "$ROOT/.env" | tail -1; echo; } | $KC_EXEC sh -c 'read -r KC_CLI_PASSWORD; [ -n "$KC_CLI_PASSWORD" ] || exit 1; export KC_CLI_PASSWORD
      /opt/keycloak/bin/kcadm.sh config credentials --server http://localhost:8080 --realm master --user "${KC_BOOTSTRAP_ADMIN_USERNAME:-$KEYCLOAK_ADMIN}" </dev/null' >/dev/null 2>&1 && return 0
  done
  return 1
}
sign_in || fail "keycloak admin login"

holders=$(kcadm get roles/super_admin/users -r "$REALM" --fields id --format csv --noquotes | tr -d '\r' | sed '/^$/d')
[[ "$(printf '%s\n' "$holders" | grep -c .)" == 1 ]] || fail "expected exactly one super_admin holder; nothing was changed"
singleton="$holders"
api_scope=$(id_of client-scopes name kc-admin-api)
[[ -n "$api_scope" ]] || fail "client scope kc-admin-api not found"
credentials=$(kcadm get "users/$singleton/credentials" -r "$REALM" --fields type --format csv --noquotes) || fail "credentials of the Super Admin cannot be read"
setup_open=true
if printf '%s\n' "$credentials" | tr -d '\r' | grep -qx otp; then setup_open=false; fi
if [[ "$CHECK" == 1 ]]; then log "check=PASS setup_open=$setup_open"; exit 0; fi

# ---- 1. Realm ---------------------------------------------------------------------------------
# The password policy applies to the next password change; stored passwords stay valid.
kcadm update "realms/$REALM" -s adminPermissionsEnabled=true \
  -s bruteForceProtected=true -s permanentLockout=false -s failureFactor=5 -s waitIncrementSeconds=60 \
  -s maxFailureWaitSeconds=900 -s maxDeltaTimeSeconds=43200 -s otpPolicyCodeReusable=false \
  -s 'passwordPolicy=length(14) and notUsername(undefined) and passwordHistory(5)' \
  -s adminEventsEnabled=true -s adminEventsDetailsEnabled=false >/dev/null
kcadm update authentication/required-actions/VERIFY_PROFILE -r "$REALM" -s enabled=false -s defaultAction=false >/dev/null
permissions=$(id_of clients clientId admin-permissions)
[[ -n "$permissions" ]] || fail "fine-grained admin permissions are not available in this Keycloak"
log "realm=hardened"

# ---- 2 and 3. Clients ---------------------------------------------------------------------------
# Service-account client without any login flow; its secret is stored in Vault only.
# Arguments: client id, Vault KV path, description, enabled. Prints the client's internal id.
ensure_client() {
  local client_id="$1" kv_path="$2" description="$3" enabled="$4" kid created=0
  kid=$(id_of clients clientId "$client_id")
  if [[ -z "$kid" ]]; then
    kcadm create clients -r "$REALM" -s clientId="$client_id" -s enabled=false -s publicClient=false -s clientAuthenticatorType=client-secret >/dev/null
    kid=$(id_of clients clientId "$client_id")
    created=1
  fi
  [[ -n "$kid" ]] || fail "client $client_id not found after create"
  kcadm update "clients/$kid" -r "$REALM" -s enabled="$enabled" -s publicClient=false -s serviceAccountsEnabled=true \
    -s standardFlowEnabled=false -s implicitFlowEnabled=false -s directAccessGrantsEnabled=false -s fullScopeAllowed=false \
    -s "description=$description" -s 'attributes."access.token.lifespan"=60' >/dev/null
  kcadm update "clients/$kid/default-client-scopes/$api_scope" -r "$REALM" -n -b '{}' >/dev/null
  if [[ "$created" == 1 || "$ROTATE" == 1 ]] || ! vault_cli kv get -field=client_secret "$kv_path" >/dev/null 2>&1; then
    if [[ "$created" == 0 ]]; then kcadm create "clients/$kid/client-secret" -r "$REALM" >/dev/null; fi
    kcadm get "clients/$kid/client-secret" -r "$REALM" --fields value --format csv --noquotes | tr -d '\r\n' \
      | vault_cli kv put "$kv_path" client_secret=- >/dev/null
    log "client=$client_id secret=stored_in_vault" >&2
  else
    log "client=$client_id secret=unchanged" >&2
  fi
  printf '%s' "$kid"
}
vault_cli secrets enable -path=secret kv-v2 >/dev/null 2>&1 || true

reader=$(ensure_client "$READER" secret/dev/admin/idp-reader "Admin Panel: read-only view of Admin accounts (D-164)" true)
management=$(id_of clients clientId realm-management)
account=$(kcadm get "clients/$reader/service-account-user" -r "$REALM" --fields id --format csv --noquotes | tr -d '\r')
[[ -n "$management" && -n "$account" ]] || fail "reader service account not found"
roles=""
for role in view-users view-realm view-events; do
  id=$(kcadm get "clients/$management/roles/$role" -r "$REALM" --fields id --format csv --noquotes | tr -d '\r')
  [[ -n "$id" ]] || fail "role $role not found"
  roles="$roles${roles:+,}{\"id\":\"$id\",\"name\":\"$role\"}"
done
kcadm create "users/$account/role-mappings/clients/$management" -r "$REALM" -b "[$roles]" >/dev/null
# Without the scope mapping the roles never reach the token (fullScopeAllowed=false).
kcadm create "clients/$reader/scope-mappings/clients/$management" -r "$REALM" -b "[$roles]" >/dev/null

setup=$(ensure_client "$SETUP" secret/dev/admin/idp-singleton-setup "Admin Panel: password and TOTP setup of the Super Admin only (D-164)" "$setup_open")
authz="clients/$permissions/authz/resource-server"
# Creates the policy or permission, or brings an existing one back to exactly this definition.
# Arguments: list resource, typed resource, name, JSON body.
ensure_authz() {
  local id
  id=$(id_of "$authz/$1" name "$3")
  if [[ -z "$id" ]]; then
    kcadm create "$authz/$2" -r "$REALM" -b "$4" >/dev/null
  else
    kcadm update "$authz/$2/$id" -r "$REALM" -n -b "$4" >/dev/null
  fi
}
ensure_authz policy policy/client singleton-setup-client "{\"name\":\"singleton-setup-client\",\"clients\":[\"$setup\"]}"
policy=$(id_of "$authz/policy" name singleton-setup-client)
[[ -n "$policy" ]] || fail "client policy not found after create"
ensure_authz permission permission/scope singleton-setup \
  "{\"name\":\"singleton-setup\",\"resourceType\":\"Users\",\"resources\":[\"$singleton\"],\"scopes\":[\"view\",\"manage\",\"reset-password\"],\"policies\":[\"$policy\"]}"
log "reader=view-only setup=singleton_only setup_open=$setup_open"
log "PASS"
unset VAULT_TOKEN
