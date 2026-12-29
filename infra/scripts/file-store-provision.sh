#!/usr/bin/env bash
# The private file store (D-086, D-148). Authorized Linux host only. Idempotent; no secret is printed.
#
#   1. Policy files-read and AppRole files: read on the credentials of the consumers, nothing else.
#   2. The credentials of each consumer, created ONCE: secret/files/market-documents, the S3 secret and the
#      link key of opportunity-service; secret/files/identity-evidence, the S3 secret of identity-service.
#   3. vault-agent-files, then a wait until the files it writes hold the values of Vault.
#   4. The store, its door, and one private bucket per consumer, made from inside the store.
#
# It opens no upload: opportunity-service takes no file while no virus scanner is configured.
set -euo pipefail

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
COMPOSE="$(HAMSU_ROOT="$ROOT" bash "$(dirname "${BASH_SOURCE[0]}")/compose-files.sh")"
APPROLE_DIR="$ROOT/var/vault/approle-files"
ROLE="auth/approle/role/files"
# Bucket, name of the volume of its consumer, and the credentials this consumer holds.
CONSUMERS=("market-documents market secret_key url_signing_key" "identity-evidence identity secret_key")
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
for consumer in "${CONSUMERS[@]}"; do
  read -r bucket _ fields <<<"$consumer"
  if vault_cli kv metadata get "secret/files/$bucket" </dev/null >/dev/null 2>&1; then
    for field in $fields; do
      [[ -n "$(vault_cli kv get -field="$field" "secret/files/$bucket" </dev/null 2>/dev/null)" ]] \
        || fail "the stored credentials of $bucket are unreadable or empty; restore them"
    done
    log "credentials=kept bucket=$bucket"
  else
    # shellcheck disable=SC2086 # one argument per field
    python3 -c 'import json, secrets, sys; print(json.dumps({field: secrets.token_hex(32) for field in sys.argv[1:]}))' $fields \
      | vault_cli kv put -cas=0 "secret/files/$bucket" - >/dev/null || fail "the credentials of $bucket were not created"
    log "credentials=created bucket=$bucket"
  fi
done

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
in_vault() { vault_cli kv get -field="$2" "secret/files/$1" </dev/null 2>/dev/null | hash_of; }
in_agent() { $COMPOSE exec -T vault-agent-files cat "$1" </dev/null 2>/dev/null; }
delivered() {
  local consumer bucket volume fields field
  for consumer in "${CONSUMERS[@]}"; do
    read -r bucket volume fields <<<"$consumer"
    for field in $fields; do
      same "$(in_agent "/run/files-$volume/$field" | hash_of)" "$(in_vault "$bucket" "$field")" || return 1
    done
    same "$(in_agent /run/files-store/s3.json | python3 -c 'import json, sys
[i] = [i for i in json.load(sys.stdin)["identities"] if i["name"] == sys.argv[1]]
print(i["credentials"][0]["secretKey"])' "$bucket" 2>/dev/null | hash_of)" "$(in_vault "$bucket" secret_key)" || return 1
  done
}
for _ in $(seq 1 60); do delivered && break; sleep 1; done
delivered || fail "the agent did not deliver the credentials"

# ---- 4. Store, door and buckets ----------------------------------------------------------------
# Recreated, because the store reads its identities only when it starts.
$COMPOSE up -d --force-recreate --no-deps --wait --wait-timeout 180 minio >/dev/null 2>&1 </dev/null || fail "the store did not start"
$COMPOSE up -d --force-recreate --no-deps files >/dev/null 2>&1 </dev/null || fail "the door of the store did not start"
weed() { echo "$1" | $COMPOSE exec -T minio weed shell -master=127.0.0.1:9333 2>/dev/null; }
has_bucket() { weed s3.bucket.list | grep -qE "^[[:space:]]*$1([[:space:]]|\$)"; }
buckets=()
for consumer in "${CONSUMERS[@]}"; do
  read -r bucket _ <<<"$consumer"
  for _ in $(seq 1 30); do
    has_bucket "$bucket" && break
    weed "s3.bucket.create -name $bucket" >/dev/null || true
    sleep 2
  done
  has_bucket "$bucket" || fail "the bucket $bucket is missing"
  buckets+=("$bucket")
done
unset VAULT_TOKEN
log "PASS buckets=$(IFS=,; echo "${buckets[*]}")"
