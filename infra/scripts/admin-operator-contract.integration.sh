#!/usr/bin/env bash
# Admin identity clients and operator contract against real Keycloak and Vault (D-161, D-163, D-164). CI or an isolated Linux host.
# Two networks reproduce the planes: Keycloak and the publisher on the Admin one; Vault, the Agent,
# the publisher and a stand-in for a main-plane service on the other. Everything is disposable;
# secrets are generated here, kept in a private temporary directory and never printed.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
image_of() { grep -oE "$1@sha256:[0-9a-f]{64}" "$ROOT/$2" | sort -u | head -1; }
KEYCLOAK_IMAGE=$(image_of 'ghcr.io/robin-process-co/hamsu-keycloak' docker-compose.dev.yml)
VAULT_IMAGE=$(image_of 'ghcr.io/robin-process-co/hamsu-vault:[0-9.]+' docker-compose.vault.yml)
NODE_IMAGE=$(image_of 'node:26-alpine' infra/docker/node26-runtime/Dockerfile)
CURL_IMAGE=$(image_of 'curlimages/curl:[0-9.]+' docker-compose.dev.yml)
P="hamsu-opc-$$"
WORK=$(mktemp -d)
chmod 0755 "$WORK"
mkdir -m 0700 "$WORK/approle" "$WORK/private"

cleanup() {
  docker ps -aq --filter "name=^$P-" | xargs -r docker rm -f >/dev/null 2>&1 || true
  docker network rm "$P-admin" "$P-main" >/dev/null 2>&1 || true
  docker volume rm "$P-vault" "$P-keys" >/dev/null 2>&1 || true
  sudo -n rm -rf "$WORK" 2>/dev/null || rm -rf "$WORK" || true
}
trap cleanup EXIT
on_error() {
  echo "integration setup failed at line $1" >&2
  for c in publisher agent; do echo "--- $c" >&2; docker logs --tail 15 "$P-$c" >&2 2>&1 || true; done
}
trap 'on_error $LINENO' ERR
wait_for() { # description, seconds, command...
  local what="$1" limit="$2"; shift 2
  for _ in $(seq 1 "$limit"); do "$@" >/dev/null 2>&1 && return 0; sleep 1; done
  echo "timeout: $what" >&2; return 1
}

random() { head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n'; }
KC_ADMIN_PASSWORD=$(random)
docker network create "$P-admin" >/dev/null
docker network create "$P-main" >/dev/null

docker run -d --name "$P-keycloak" --network "$P-admin" --network-alias keycloak-admin -p 127.0.0.1:18080:8080 \
  -e KEYCLOAK_ADMIN=admin -e KEYCLOAK_ADMIN_PASSWORD="$KC_ADMIN_PASSWORD" -e KC_HTTP_ENABLED=true -e KC_TRACING_ENABLED=false \
  -v "$ROOT/infra/keycloak/hamsu-admin-realm.json:/opt/keycloak/data/import/hamsu-admin-realm.json:ro" \
  "$KEYCLOAK_IMAGE" start-dev --http-port=8080 --hostname-strict=false --import-realm >/dev/null
docker run -d --name "$P-vault" --network "$P-main" --network-alias vault -p 127.0.0.1:18200:8200 --user 0:0 --cap-add IPC_LOCK \
  -e VAULT_ADDR=http://127.0.0.1:8200 -e VAULT_API_ADDR=http://vault:8200 --entrypoint vault \
  -v "$ROOT/infra/vault/config.hcl:/vault/config/config.hcl:ro" -v "$P-vault:/vault/data" \
  "$VAULT_IMAGE" server -config=/vault/config/config.hcl >/dev/null

vault_answers() { curl -s -o /dev/null -m 3 http://127.0.0.1:18200/v1/sys/seal-status; }
wait_for vault 60 vault_answers
(umask 077; docker exec "$P-vault" vault operator init -key-shares=1 -key-threshold=1 -format=json >"$WORK/private/init.json")
unseal() { python3 -c 'import json,sys; sys.stdout.write(json.load(open(sys.argv[1]))["unseal_keys_b64"][0])' "$WORK/private/init.json" \
  | docker exec -i "$P-vault" sh -c 'read -r k || true; vault operator unseal "$k" >/dev/null'; }
unseal
wait_for keycloak 180 curl -sf -m 3 http://127.0.0.1:18080/realms/hamsu-admin/.well-known/openid-configuration

VAULT_TOKEN=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["root_token"])' "$WORK/private/init.json")
provision() {
  VAULT_TOKEN="$VAULT_TOKEN" KC_EXEC="docker exec -i $P-keycloak" VAULT_EXEC="docker exec -i $P-vault" APPROLE_DIR="$WORK/approle" \
    POLICY_DIR="$ROOT/infra/vault/policies" START="true" bash "$ROOT/infra/scripts/admin-operator-contract-provision.sh"
}
provision
provision   # idempotent

# D-164: one synthetic Super Admin, then the two narrow clients, twice.
kcadm() { docker exec -i "$P-keycloak" /opt/keycloak/bin/kcadm.sh "$@"; }
kcadm create users -r hamsu-admin -s username=hamsuadmin -s enabled=true -s emailVerified=true -s email=root@example.invalid \
  -s firstName=Test -s lastName=Root >/dev/null
kcadm add-roles -r hamsu-admin --uusername hamsuadmin --rolename super_admin >/dev/null
OPC_SINGLETON=$(kcadm get users -r hamsu-admin -q username=hamsuadmin -q exact=true --fields id --format csv --noquotes | tr -d '\r')
export OPC_SINGLETON VAULT_TOKEN KC_EXEC="docker exec -i $P-keycloak" VAULT_EXEC="docker exec -i $P-vault"
env -u VAULT_TOKEN bash "$ROOT/infra/scripts/admin-idp-clients-provision.sh" --check
[[ -z "$(kcadm get clients -r hamsu-admin -q clientId=hamsu-admin-idp-reader --fields id --format csv --noquotes)" ]] # --check changed nothing
bash "$ROOT/infra/scripts/admin-idp-clients-provision.sh"
bash "$ROOT/infra/scripts/admin-idp-clients-provision.sh"
# The token the Admin runtime Agent would hold, so the delivered policy itself is tested.
vault_root() { docker exec -i "$P-vault" env VAULT_TOKEN="$VAULT_TOKEN" vault "$@"; }
vault_root policy write admin-runtime-read - <"$ROOT/infra/vault/policies/admin-runtime-read.hcl" >/dev/null
OPC_RUNTIME_TOKEN=$(vault_root token create -policy=admin-runtime-read -no-default-policy -ttl=30m -field=token)
export OPC_RUNTIME_TOKEN

# The Agent starts before any key was published, as on a first installation. Only its render
# interval differs from the deployed file.
sed 's/"60s"/"2s"/' "$ROOT/infra/vault/agent/agent-signing-keys.hcl" >"$WORK/agent.hcl"
docker run -d --name "$P-agent" --network "$P-main" --user 0:0 -e VAULT_ADDR=http://vault:8200 --entrypoint vault \
  -v "$WORK/agent.hcl:/vault/agent/agent-signing-keys.hcl:ro" -v "$ROOT/infra/vault/agent/admin-signing-keys.ctmpl:/vault/agent/admin-signing-keys.ctmpl:ro" \
  -v "$WORK/approle/admin-signing-keys-read:/vault/approle:ro" -v "$P-keys:/run/admin-signing-keys" \
  "$VAULT_IMAGE" agent -config=/vault/agent/agent-signing-keys.hcl >/dev/null
docker create --name "$P-publisher" --network "$P-admin" -e ADMIN_JWKS_URL=http://keycloak-admin:8080/realms/hamsu-admin/protocol/openid-connect/certs \
  -e VAULT_ADDR=http://vault:8200 -e SIGNING_KEYS_VAULT_PATH=hamsu/admin-idp/signing-keys -e VAULT_ROLE_ID_FILE=/vault/approle/role_id \
  -e VAULT_SECRET_ID_FILE=/vault/approle/secret_id -e PUBLISH_INTERVAL_SECONDS=10 \
  -v "$ROOT/infra/admin-signing-keys/publisher.mjs:/app/publisher.mjs:ro" -v "$WORK/approle/admin-signing-keys-publish:/vault/approle:ro" \
  "$NODE_IMAGE" node /app/publisher.mjs >/dev/null
docker network connect "$P-main" "$P-publisher"
docker start "$P-publisher" >/dev/null

# Stand-in for a main-plane service: sees the key file read-only, has no path to Keycloak.
docker run -d --name "$P-service" --network "$P-main" -v "$P-keys:/run/admin-signing-keys:ro" --entrypoint sleep "$CURL_IMAGE" 3600 >/dev/null
wait_for "delivered keys" 90 docker exec "$P-service" test -s /run/admin-signing-keys/signing-keys.json

export OPC_PREFIX="$P" OPC_WORK="$WORK" OPC_KC=http://127.0.0.1:18080 OPC_VAULT=http://127.0.0.1:18200 OPC_KC_PASSWORD="$KC_ADMIN_PASSWORD"
export OPC_READ_APPROLE="$WORK/approle/admin-signing-keys-read" OPC_PUBLISH_APPROLE="$WORK/approle/admin-signing-keys-publish"
trap - ERR
set +e
node "$ROOT/admin/src/lib/admin-idp-clients.live.test.cjs"
clients=$?
unset VAULT_TOKEN OPC_RUNTIME_TOKEN
node "$ROOT/admin/src/lib/operator-contract.live.test.cjs"
code=$?
if [ "$code" -ne 0 ]; then
  for c in publisher agent; do echo "--- $c"; docker logs --tail 25 "$P-$c" 2>&1 | cut -c1-300; done
fi
exit $((code || clients))
