#!/usr/bin/env bash
# Identities of the main-plane services (D-163). Authorized Linux host only. Idempotent; no secret is printed.
#
#   1. Realm hamsu-services on the main Keycloak: no people, tokens of 300 s; the edge does not publish it.
#   2. One optional client scope per API, which adds only that API's audience. Each client gets only the
#      scopes of the APIs it calls (scopes_of).
#   3. One confidential client per service, "svc-<service>-service": client credentials only.
#   4. Its secret goes from Keycloak straight into Vault, secret/services/<service>/client.
#   5. One AppRole per service that reads only that path, and its Agent.
#
# Option: --rotate-secrets. Overridable for isolated verification: KC_EXEC, VAULT_EXEC, APPROLE_DIR, START.
set -euo pipefail

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
COMPOSE="$(HAMSU_ROOT="$ROOT" bash "$(dirname "${BASH_SOURCE[0]}")/compose-files.sh")"
KC_EXEC="${KC_EXEC:-$COMPOSE exec -T keycloak}"
VAULT_EXEC="${VAULT_EXEC:-$COMPOSE exec -T -e VAULT_ADDR=http://127.0.0.1:8200 vault}"
# Not below var/vault/approle: other containers mount that directory whole.
APPROLE_DIR="${APPROLE_DIR:-$ROOT/var/vault/approle-services}"
START="${START:-$COMPOSE up -d --force-recreate --no-deps vault-agent-opportunity vault-agent-competition vault-agent-identity-client vault-agent-notification-client vault-agent-contract-client}"
REALM="hamsu-services"
SERVICES=(opportunity competition identity notification contract)
ROTATE=0
case "${1:-}" in
  "") ;;
  --rotate-secrets) ROTATE=1 ;;
  *) echo "service_identity: unknown option $1" >&2; exit 2 ;;
esac

log() { echo "service_identity: $*"; }
fail() { echo "service_identity: FAIL — $*" >&2; exit 1; }

if [[ -z "${VAULT_TOKEN:-}" ]]; then
  INIT="$ROOT/var/vault/keys/init.json"
  [[ -r "$INIT" ]] || fail "VAULT_TOKEN unset and $INIT unreadable"
  VAULT_TOKEN=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["root_token"])' "$INIT")
fi
vault_cli() { $VAULT_EXEC env VAULT_TOKEN="$VAULT_TOKEN" vault "$@"; }
kcadm() { $KC_EXEC /opt/keycloak/bin/kcadm.sh "$@" </dev/null; }
# Each kcadm call starts a Java program for two to three seconds, and the market is stopped meanwhile. So what
# exists is read in one list per kind, and only what is missing is written. No secret is among the fields.
read_scopes() { scope_list=$(kcadm get client-scopes -r "$REALM" --fields 'id,name,protocolMappers(name)' --limit 1000); }
read_clients() { client_list=$(kcadm get clients -r "$REALM" --fields id,clientId,optionalClientScopes --limit 1000); }
# Arguments: a list, the field of the name, the name, the field with the parts. Prints the id, then one line per part.
entry() {
  python3 -c '
import json, sys
field, want, parts = sys.argv[1:]
for item in json.load(sys.stdin):
    if item[field] == want:
        print(item["id"])
        for part in item.get(parts) or []: print(part if isinstance(part, str) else part["name"])
        break' "$2" "$3" "$4" <<<"$1"
}
# First id of a Keycloak list filtered on one exact field. Arguments: resource, field, value.
id_of() {
  kcadm get "$1" -r "$REALM" --fields "id,$2" --format csv --noquotes --limit 1000 | tr -d '\r' \
    | awk -F, -v want="$3" '$2 == want && !seen++ { print $1 }'
}

$KC_EXEC sh -c '/opt/keycloak/bin/kcadm.sh config credentials --server http://localhost:8080 --realm master \
  --user "${KC_BOOTSTRAP_ADMIN_USERNAME:-$KEYCLOAK_ADMIN}" --password "${KC_BOOTSTRAP_ADMIN_PASSWORD:-$KEYCLOAK_ADMIN_PASSWORD}"' >/dev/null </dev/null \
  || fail "keycloak login"

# ---- 1. Realm -------------------------------------------------------------------------------
realms=$(kcadm get realms --fields realm --format csv --noquotes | tr -d '\r') || fail "realms cannot be read"
if ! grep -qx "$REALM" <<<"$realms"; then
  kcadm create realms -s realm="$REALM" -s enabled=true >/dev/null
  log "realm=created"
fi
kcadm update "realms/$REALM" -s enabled=true -s accessTokenLifespan=300 -s registrationAllowed=false \
  -s resetPasswordAllowed=false -s loginWithEmailAllowed=false -s rememberMe=false -s bruteForceProtected=true \
  -s defaultSignatureAlgorithm=RS256 -s adminEventsEnabled=true -s adminEventsDetailsEnabled=false >/dev/null

# ---- 2. API scopes --------------------------------------------------------------------------
# Arguments: scope name, audience.
read_scopes || fail "scopes cannot be read"
ensure_scope() {
  local found scope
  found=$(entry "$scope_list" name "$1" protocolMappers) || return 1
  scope=$(head -n 1 <<<"$found")
  if [[ -z "$scope" ]]; then
    kcadm create client-scopes -r "$REALM" -s name="$1" -s protocol=openid-connect \
      -s 'attributes."include.in.token.scope"=true' >/dev/null
    scope=$(id_of client-scopes name "$1")
  fi
  [[ -n "$scope" ]] || { echo "service_identity: scope $1 not found after create" >&2; return 1; }
  if ! tail -n +2 <<<"$found" | grep -qx audience; then
    kcadm create "client-scopes/$scope/protocol-mappers/models" -r "$REALM" -s name=audience -s protocol=openid-connect \
      -s protocolMapper=oidc-audience-mapper -s "config.\"included.custom.audience\"=$2" \
      -s 'config."access.token.claim"=true' -s 'config."id.token.claim"=false' >/dev/null || return 1
  fi
  echo "$scope"
}
party_recipients=$(ensure_scope hamsu-party-recipients-read hamsu-party-recipients-read) || fail "scope hamsu-party-recipients-read is not complete"
account_contact=$(ensure_scope hamsu-account-contact-read hamsu-account-contact-read) || fail "scope hamsu-account-contact-read is not complete"
config_read=$(ensure_scope hamsu-config-read hamsu-config-read) || fail "scope hamsu-config-read is not complete"
participation_read=$(ensure_scope hamsu-participation-read hamsu-participation-read) || fail "scope hamsu-participation-read is not complete"
access_code_sms=$(ensure_scope hamsu-notification-sms hamsu-notification-sms) || fail "scope hamsu-notification-sms is not complete"
fee_debt_read=$(ensure_scope hamsu-fee-debt-read hamsu-fee-debt-read) || fail "scope hamsu-fee-debt-read is not complete"
result_confirmation=$(ensure_scope hamsu-result-confirmation hamsu-result-confirmation) || fail "scope hamsu-result-confirmation is not complete"
party_standing=$(ensure_scope hamsu-party-standing-read hamsu-party-standing-read) || fail "scope hamsu-party-standing-read is not complete"
party_restriction=$(ensure_scope hamsu-party-restriction-read hamsu-party-restriction-read) || fail "scope hamsu-party-restriction-read is not complete"
allocation_disclosure=$(ensure_scope hamsu-allocation-disclosure-read hamsu-allocation-disclosure-read) || fail "scope hamsu-allocation-disclosure-read is not complete"
invoice_read=$(ensure_scope hamsu-competition-invoice-read hamsu-competition-invoice-read) || fail "scope hamsu-competition-invoice-read is not complete"
document_scan=$(ensure_scope hamsu-document-scan-read hamsu-document-scan-read) || fail "scope hamsu-document-scan-read is not complete"
scopes_of() {
  case "$1" in
    notification) echo "$party_recipients $account_contact" ;;
    opportunity) echo "$config_read $participation_read $party_restriction" ;;
    competition) echo "$config_read $participation_read $result_confirmation $party_standing $party_restriction" ;;
    identity) echo "$access_code_sms $fee_debt_read $document_scan" ;;
    contract) echo "$participation_read $allocation_disclosure $invoice_read" ;;
    *) return 1 ;;
  esac
}

# ---- 3 to 5. Clients, secrets, AppRoles --------------------------------------------------------
vault_cli secrets enable -path=secret kv-v2 >/dev/null 2>&1 </dev/null || true
vault_cli auth enable approle >/dev/null 2>&1 </dev/null || true
umask 077
read_clients || fail "clients cannot be read"
for service in "${SERVICES[@]}"; do
  client="svc-$service-service"
  path="secret/services/$service/client"
  fresh="$ROTATE"
  shape=(-s enabled=true -s publicClient=false -s clientAuthenticatorType=client-secret -s serviceAccountsEnabled=true
    -s standardFlowEnabled=false -s implicitFlowEnabled=false -s directAccessGrantsEnabled=false -s fullScopeAllowed=false)
  found=$(entry "$client_list" clientId "$client" optionalClientScopes) || fail "the list of clients cannot be understood"
  id=$(head -n 1 <<<"$found")
  if [[ -z "$id" ]]; then
    kcadm create clients -r "$REALM" -s clientId="$client" "${shape[@]}" >/dev/null
    id=$(id_of clients clientId "$client")
    fresh=1
  fi
  [[ -n "$id" ]] || fail "client $client not found after create"
  kcadm update "clients/$id" -r "$REALM" "${shape[@]}" >/dev/null
  scopes=$(scopes_of "$service") || fail "no scopes are defined for $service"
  for scope in $scopes; do
    # The client lists its scopes by name, the functions above give the id.
    name=$(python3 -c 'import json, sys; print(next((s["name"] for s in json.load(sys.stdin) if s["id"] == sys.argv[1]), ""))' "$scope" <<<"$scope_list")
    if [[ -n "$name" ]] && tail -n +2 <<<"$found" | grep -qxF "$name"; then continue; fi
    kcadm update "clients/$id/optional-client-scopes/$scope" -r "$REALM" -n -b '{}' >/dev/null
  done

  if ! vault_cli kv get -field=client_secret "$path" >/dev/null 2>&1 </dev/null; then fresh=1; fi
  if [[ "$fresh" == 1 ]]; then
    kcadm create "clients/$id/client-secret" -r "$REALM" >/dev/null
    # Through a pipe: the secret never lands in a variable, file or log here.
    kcadm get "clients/$id/client-secret" -r "$REALM" --fields value --format csv --noquotes | tr -d '\r\n' \
      | vault_cli kv put "$path" client_secret=- >/dev/null
    log "client=$client secret=stored_in_vault"
  else
    log "client=$client secret=unchanged"
  fi
  # Also for a kept secret: an earlier run may have stopped after storing an empty value.
  [[ -n "$(vault_cli kv get -field=client_secret "$path" </dev/null | tr -d '\r\n' | head -c 1)" ]] || fail "$client: empty secret stored; run again with --rotate-secrets"

  role="service-$service"
  printf 'path "secret/data/services/%s/client" {\n  capabilities = ["read"]\n}\n' "$service" | vault_cli policy write "$role" - >/dev/null
  vault_cli write "auth/approle/role/$role" "token_policies=$role" token_ttl=15m token_max_ttl=1h secret_id_ttl=0 >/dev/null </dev/null
  mkdir -p "$APPROLE_DIR/$service"
  vault_cli read -field=role_id "auth/approle/role/$role/role-id" >"$APPROLE_DIR/$service/role_id" </dev/null
  [[ -s "$APPROLE_DIR/$service/secret_id" ]] \
    || vault_cli write -field=secret_id -f "auth/approle/role/$role/secret-id" >"$APPROLE_DIR/$service/secret_id" </dev/null
done
$START >/dev/null
log "PASS realm=$REALM"
unset VAULT_TOKEN
