#!/usr/bin/env bash
# Admin operator contract provisioning (Decisions D-161, D-163). Authorized Linux host only. Idempotent.
#
#   1. Keycloak hamsu-admin, per command API: a client whose id is the API audience (Keycloak
#      resolves the exchange parameter `audience` to a client; it has no login flow and is never
#      used to sign in) and the client scope <audience>-aud that adds only that audience.
#   2. Keycloak client hamsu-admin-panel: standard token exchange enabled, those scopes optional,
#      access tokens of 60 seconds. Exchanged tokens inherit this lifetime, so a longer value would
#      make every operator token invalid. The Admin backend renews its server-side session token.
#   3. Vault: policies and AppRoles of the signing-key publisher (Admin plane) and of the Agent that
#      delivers the public keys to the main plane; check-and-set on the document.
#   4. Starts the publisher and the Agent.
#
# No user, role, password or grant is touched. No secret is printed.
# Overridable for isolated verification: KC_EXEC, VAULT_EXEC, APPROLE_DIR, POLICY_DIR, START,
# KC_SERVER, COMMAND_AUDIENCES, VAULT_TOKEN.
set -euo pipefail

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
COMPOSE="$(HAMSU_ROOT="$ROOT" bash "$(dirname "${BASH_SOURCE[0]}")/compose-files.sh")"
KC_EXEC="${KC_EXEC:-$COMPOSE exec -T keycloak-admin}"
VAULT_EXEC="${VAULT_EXEC:-$COMPOSE exec -T -e VAULT_ADDR=http://127.0.0.1:8200 vault}"
# Not below var/vault/approle: admin-panel mounts that directory, and whoever holds the publisher's
# AppRole can publish keys of their own and sign operator tokens with them.
APPROLE_DIR="${APPROLE_DIR:-$ROOT/var/vault/approle-signing-keys}"
POLICY_DIR="${POLICY_DIR:-$ROOT/infra/vault/policies}"
START="${START:-$COMPOSE up -d --build --force-recreate admin-signing-keys-publisher vault-agent-signing-keys}"
COMMAND_AUDIENCES="${COMMAND_AUDIENCES:-hamsu-identity-kyc-command hamsu-marketplace-command hamsu-config-command hamsu-notification-command hamsu-competition-finance-command hamsu-contract-finance-read hamsu-contract-command}"
REALM="hamsu-admin"
PANEL="hamsu-admin-panel"
DOCUMENT="secret/hamsu/admin-idp/signing-keys"

log() { echo "admin_operator_contract: $*"; }
fail() { echo "admin_operator_contract: FAIL — $*" >&2; exit 1; }

if [[ -z "${VAULT_TOKEN:-}" ]]; then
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

$KC_EXEC sh -c '/opt/keycloak/bin/kcadm.sh config credentials --server http://localhost:8080 --realm master \
  --user "${KC_BOOTSTRAP_ADMIN_USERNAME:-$KEYCLOAK_ADMIN}" --password "${KC_BOOTSTRAP_ADMIN_PASSWORD:-$KEYCLOAK_ADMIN_PASSWORD}"' >/dev/null \
  || fail "keycloak admin login"

# ---- 1 and 2. Keycloak ----------------------------------------------------------------------
panel=$(id_of clients clientId "$PANEL")
[[ -n "$panel" ]] || fail "client $PANEL not found"
kcadm update "clients/$panel" -r "$REALM" -s 'attributes."standard.token.exchange.enabled"=true' \
  -s 'attributes."access.token.lifespan"=60' >/dev/null

for audience in $COMMAND_AUDIENCES; do
  [[ "$audience" =~ ^[a-z0-9-]+$ ]] || fail "invalid audience name"
  if [[ -z "$(id_of clients clientId "$audience")" ]]; then
    kcadm create clients -r "$REALM" -s clientId="$audience" -s enabled=true -s publicClient=false \
      -s description="Audience of a command API (D-161). No login flow." -s standardFlowEnabled=false \
      -s implicitFlowEnabled=false -s directAccessGrantsEnabled=false -s serviceAccountsEnabled=false \
      -s fullScopeAllowed=false >/dev/null
  fi
  scope=$(id_of client-scopes name "$audience-aud")
  if [[ -z "$scope" ]]; then
    kcadm create client-scopes -r "$REALM" -s name="$audience-aud" -s protocol=openid-connect \
      -s 'attributes."include.in.token.scope"=false' -s 'attributes."display.on.consent.screen"=false' >/dev/null
    scope=$(id_of client-scopes name "$audience-aud")
  fi
  [[ -n "$scope" ]] || fail "client scope $audience-aud not found after create"
  if ! kcadm get "client-scopes/$scope/protocol-mappers/models" -r "$REALM" --fields name --format csv --noquotes | tr -d '\r' | grep -qx audience; then
    kcadm create "client-scopes/$scope/protocol-mappers/models" -r "$REALM" -s name=audience -s protocol=openid-connect \
      -s protocolMapper=oidc-audience-mapper -s "config.\"included.client.audience\"=$audience" \
      -s 'config."access.token.claim"=true' -s 'config."id.token.claim"=false' >/dev/null
  fi
  # Optional, never default: a session token must not carry a command audience.
  kcadm update "clients/$panel/optional-client-scopes/$scope" -r "$REALM" -n -b '{}' >/dev/null
  log "exchange_audience=$audience scope=$audience-aud panel=optional"
done

# ---- 3. Vault -------------------------------------------------------------------------------
vault_cli secrets enable -path=secret kv-v2 >/dev/null 2>&1 || true
vault_cli auth enable approle >/dev/null 2>&1 || true
vault_cli kv metadata put -cas-required=true -max-versions=20 "$DOCUMENT" >/dev/null
umask 077
for role in publish read; do
  name="admin-signing-keys-$role"
  vault_cli policy write "$name" - <"$POLICY_DIR/$name.hcl" >/dev/null
  vault_cli write "auth/approle/role/$name" "token_policies=$name" token_ttl=15m token_max_ttl=1h secret_id_ttl=0 >/dev/null
  mkdir -p "$APPROLE_DIR/$name"
  vault_cli read -field=role_id "auth/approle/role/$name/role-id" >"$APPROLE_DIR/$name/role_id"
  [[ -s "$APPROLE_DIR/$name/secret_id" ]] || vault_cli write -field=secret_id -f "auth/approle/role/$name/secret-id" >"$APPROLE_DIR/$name/secret_id"
done
log "vault_policies=admin-signing-keys-publish,admin-signing-keys-read document=$DOCUMENT cas_required=true"

# ---- 4. Publisher and Agent ------------------------------------------------------------------
$START >/dev/null
log "PASS"
unset VAULT_TOKEN
