#!/usr/bin/env bash
# Opens a file store written by the former Vault version with the image pinned in Compose: unseal with the
# same key, read, write, sign in by AppRole. Then opens it once more with the former version, which tells
# whether going back works for this pair. Real Vault in disposable containers, synthetic data only.
# A new pin: set FORMER to the image it replaces.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
FORMER="hashicorp/vault:2.2.2@sha256:18c03dcc5589b1a67eb3c7bd74d6982747f0d835a285516b87e3992f085de5a4"
PINNED="$(sed -n 's/^ *image: \(ghcr.io\/robin-process-co\/hamsu-vault:.*\)$/\1/p' "$ROOT/docker-compose.vault.yml" | head -n1)"
version_of() { sed -E 's/^[^:]*:([^@]*)@.*$/\1/' <<<"$1"; }
P="hamsu-store-$$"; WORK="$(mktemp -d)"; TOKEN=""; UNSEAL=""; NOW=""; OK=0; BAD=0
pass() { OK=$((OK + 1)); echo "PASS $1"; }
bad() { BAD=$((BAD + 1)); echo "FAIL $1"; }
check() { local name="$1"; shift; if "$@"; then pass "$name"; else bad "$name"; fi; }
cleanup() {
  docker ps -aq --filter "name=$P" | xargs -r docker rm -f -v >/dev/null 2>&1 || true
  docker volume rm "$P" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT
until_ok() { local _; for _ in $(seq 60); do if "$@" >/dev/null 2>&1; then return 0; fi; sleep 1; done; echo "not ready: $1" >&2; return 1; }
address() { docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$NOW"; }
api() { curl -fsS -H "X-Vault-Token: $TOKEN" "http://$(address):8200/v1/$1" "${@:2}"; }
field() { python3 -c 'import json,sys
v = json.load(sys.stdin)
for k in sys.argv[1].split("."): v = v[int(k)] if isinstance(v, list) else v[k]
print(str(v).lower() if isinstance(v, bool) else v)' "$1"; }
# Same user, entrypoint, configuration and data path as the Compose service.
start() {
  NOW="$P-$1"
  docker run -d --name "$NOW" --user 0:0 --cap-add IPC_LOCK -e VAULT_ADDR=http://127.0.0.1:8200 \
    -v "$ROOT/infra/vault/config.hcl:/vault/config/config.hcl:ro" -v "$P:/vault/data" \
    --entrypoint vault "$2" server -config=/vault/config/config.hcl >/dev/null
  until_ok curl -sS "http://$(address):8200/v1/sys/seal-status"
}
stop() { docker stop "$NOW" >/dev/null; docker rm "$NOW" >/dev/null; }
unseal() { api sys/unseal -X PUT -d "{\"key\":\"$UNSEAL\"}" >/dev/null; until_ok api sys/health; }
runs() { [[ "$(api sys/seal-status | field version)" == "$1" ]]; }
sealed() { [[ "$(api sys/seal-status | field sealed)" == true ]]; }
value() { [[ "$(api "secret/data/dev/main/smtp${2:-}" | field data.data.password)" == "$1" ]]; }
sign_in() { curl -fsS "http://$(address):8200/v1/auth/approle/login" -X POST -d "{\"role_id\":\"$ROLE\",\"secret_id\":\"$SECRET\"}" | field auth.client_token; }
# The Agent's way: sign in by AppRole, read what the policy allows, get refused on the rest.
agent_reads() {
  local token code
  token="$(sign_in)" || return 1
  [[ "$(TOKEN="$token" api secret/data/dev/main/smtp | field data.data.password)" == "$1" ]] || return 1
  code="$(curl -sS -o /dev/null -w '%{http_code}' -H "X-Vault-Token: $token" "http://$(address):8200/v1/sys/mounts")"
  [[ "$code" == 403 ]]
}

[[ -n "$PINNED" && "$PINNED" != "$FORMER" ]] || { echo "store-upgrade: FAIL the pinned image is the former one" >&2; exit 1; }
docker volume create "$P" >/dev/null

# ---- a store of the former version ----
start former "$FORMER"
api sys/init -X PUT -d '{"secret_shares":1,"secret_threshold":1}' >"$WORK/init.json"
UNSEAL="$(field keys_base64.0 <"$WORK/init.json")"; TOKEN="$(field root_token <"$WORK/init.json")"
unseal
check "the former version wrote the store" runs "$(version_of "$FORMER")"
api sys/mounts/secret -X POST -d '{"type":"kv","options":{"version":"2"}}' >/dev/null
until_ok api secret/config
api secret/data/dev/main/smtp -X POST -d '{"data":{"password":"synthetic-one"}}' >/dev/null
api secret/data/dev/main/smtp -X POST -d '{"data":{"password":"synthetic-two"}}' >/dev/null
api sys/auth/approle -X POST -d '{"type":"approle"}' >/dev/null
python3 -c 'import json,sys; print(json.dumps({"policy": open(sys.argv[1]).read()}))' "$ROOT/infra/vault/policies/identity-smtp-read.hcl" >"$WORK/policy.json"
api sys/policies/acl/identity-smtp-read -X PUT -d "@$WORK/policy.json" >/dev/null
api auth/approle/role/identity-smtp -X POST -d '{"token_policies":"identity-smtp-read","token_ttl":"15m","token_max_ttl":"1h","secret_id_ttl":"0"}' >/dev/null
ROLE="$(api auth/approle/role/identity-smtp/role-id | field data.role_id)"
SECRET="$(api auth/approle/role/identity-smtp/secret-id -X POST | field data.secret_id)"
check "AppRole reads its secret before the change" agent_reads synthetic-two
stop

# ---- the pinned version on the same store ----
start pinned "$PINNED"
check "the pinned version runs" runs "$(version_of "$PINNED")"
check "it starts sealed" sealed
unseal
check "the current secret is there" value synthetic-two
check "the earlier version of the secret is there" value synthetic-one "?version=1"
check "the same AppRole credentials work, with the same limits" agent_reads synthetic-two
api secret/data/dev/main/smtp -X POST -d '{"data":{"password":"synthetic-three"}}' >/dev/null
stop
start pinned-again "$PINNED"; unseal
check "a new secret survives a restart" value synthetic-three
stop

# ---- and back; the vendor promises nothing here, so a change in this answer has to be seen ----
start back "$FORMER"; unseal
check "the former version opens the store again" value synthetic-three
check "AppRole works there too" agent_reads synthetic-three

echo "store-upgrade: $(version_of "$FORMER") -> $(version_of "$PINNED") passed=$OK failed=$BAD"
[[ "$BAD" == 0 ]]
