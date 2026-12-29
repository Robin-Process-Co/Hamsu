#!/usr/bin/env bash
# The private file store (D-086, D-148). Authorized Linux host only. Idempotent; no secret is printed.
#
#   1. Policy files-read and AppRole files: read on the credentials of the consumers, nothing else.
#   2. secret/files/market-documents, created ONCE: the S3 secret and the link key of opportunity-service.
#   3. vault-agent-files, then a wait until the files it writes hold the values of Vault.
#   4. The store, its door, and the private bucket. The bucket is made from inside the store.
#
# It opens no upload: opportunity-service takes no file while no virus scanner is configured.
set -euo pipefail

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
COMPOSE="$(HAMSU_ROOT="$ROOT" bash "$(dirname "${BASH_SOURCE[0]}")/compose-files.sh")"
APPROLE_DIR="$ROOT/var/vault/approle-files"
ROLE="auth/approle/role/files"
SECRET="secret/files/market-documents"
BUCKET=market-documents
[[ $# == 0 ]] || { echo "file_store: unknown option $1" >&2; exit 2; }
log() { echo "file_store: $*"; }
fail() { echo "file_store: FAIL — $*" >&2; exit 1; }

if [[ -z "${VAULT_TOKEN:-}" ]]; then
  INIT="$ROOT/var/vault/keys/init.json"
  [[ -r "$INIT" ]] || fail "VAULT_TOKEN unset and $INIT unreadable"
  VAULT_TOKEN=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["root_token"])' "$INIT")
fi
# Passed by name, so the token is in no process list.
export VAULT_TOKEN
VAULT_CID=$($COMPOSE ps -q vault </dev/null)
[[ -n "$VAULT_CID" ]] || fail "vault container not found"
vault_cli() { docker exec -i -e VAULT_ADDR=http://127.0.0.1:8200 -e VAULT_TOKEN "$VAULT_CID" vault "$@"; }
vault_cli status >/dev/null 2>&1 </dev/null || fail "vault sealed or unreachable"

# ---- 1. Policy and AppRole ---------------------------------------------------------------------
vault_cli policy write files-read - <"$ROOT/infra/vault/policies/files-read.hcl" >/dev/null
vault_cli write "$ROLE" token_policies=files-read token_ttl=15m token_max_ttl=1h secret_id_ttl=0 </dev/null >/dev/null

# ---- 2. Credentials ----------------------------------------------------------------------------
# cas=0 is refused by Vault itself when any version exists, whatever this script believes.
if vault_cli kv metadata get "$SECRET" </dev/null >/dev/null 2>&1; then
  for field in secret_key url_signing_key; do
    [[ -n "$(vault_cli kv get -field="$field" "$SECRET" </dev/null 2>/dev/null)" ]] || fail "the stored credentials are unreadable or empty; restore them"
  done
  log "credentials=kept"
else
  python3 -c 'import json, secrets; print(json.dumps({"secret_key": secrets.token_hex(32), "url_signing_key": secrets.token_hex(32)}))' \
    | vault_cli kv put -cas=0 "$SECRET" - >/dev/null || fail "the credentials were not created"
  log "credentials=created"
fi

# ---- 3. Agent ----------------------------------------------------------------------------------
umask 077
mkdir -p "$APPROLE_DIR"
vault_cli read -field=role_id "$ROLE/role-id" </dev/null >"$APPROLE_DIR/role_id"
[[ -s "$APPROLE_DIR/secret_id" ]] || vault_cli write -field=secret_id -f "$ROLE/secret-id" </dev/null >"$APPROLE_DIR/secret_id"
$COMPOSE up -d --force-recreate --no-deps vault-agent-files >/dev/null 2>&1 </dev/null || fail "the agent did not start"
# Files of an earlier run survive in the volumes, so they are compared with Vault. Only hashes are compared,
# and nothing at all has no hash: two empty answers are not equal credentials.
hash_of() { python3 -c 'import hashlib, sys; v = sys.stdin.buffer.read().strip(); print(hashlib.sha256(v).hexdigest() if v else "")'; }
same() { [[ -n "$1" && -n "$2" && "$1" == "$2" ]]; }
in_vault() { vault_cli kv get -field="$1" "$SECRET" </dev/null 2>/dev/null | hash_of; }
in_agent() { $COMPOSE exec -T vault-agent-files cat "$1" </dev/null 2>/dev/null; }
delivered() {
  local field
  for field in secret_key url_signing_key; do
    same "$(in_agent "/run/files-market/$field" | hash_of)" "$(in_vault "$field")" || return 1
  done
  same "$(in_agent /run/files-store/s3.json \
    | python3 -c 'import json,sys; [i] = json.load(sys.stdin)["identities"]; print(i["credentials"][0]["secretKey"])' 2>/dev/null | hash_of)" \
    "$(in_vault secret_key)"
}
for _ in $(seq 1 60); do delivered && break; sleep 1; done
delivered || fail "the agent did not deliver the credentials"

# ---- 4. Store, door and bucket -----------------------------------------------------------------
# Recreated, because the store reads its identities only when it starts.
$COMPOSE up -d --force-recreate --no-deps --wait --wait-timeout 180 minio >/dev/null 2>&1 </dev/null || fail "the store did not start"
$COMPOSE up -d --force-recreate --no-deps files >/dev/null 2>&1 </dev/null || fail "the door of the store did not start"
weed() { echo "$1" | $COMPOSE exec -T minio weed shell -master=127.0.0.1:9333 2>/dev/null; }
has_bucket() { weed s3.bucket.list | grep -qE "^[[:space:]]*$BUCKET([[:space:]]|\$)"; }
for _ in $(seq 1 30); do
  has_bucket && break
  weed "s3.bucket.create -name $BUCKET" >/dev/null || true
  sleep 2
done
has_bucket || fail "the bucket $BUCKET is missing"
unset VAULT_TOKEN
log "PASS bucket=$BUCKET"
