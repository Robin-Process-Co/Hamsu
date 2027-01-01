#!/usr/bin/env bash
# Development-host Vault SMTP bootstrap (authorized Linux only).
# Idempotent init of file-backend Vault + AppRole + Agent for /opt/hamsu.
# Does NOT enable Admin credential submission (SMTP_SECURE_STORAGE_READY).
#   vault-smtp-dev-bootstrap.sh          restart Vault with the pinned image and prepare it
#   vault-smtp-dev-bootstrap.sh images   only fetch the images; a release calls this before its first change
set -euo pipefail

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
cd "$ROOT"
compose_files="$(HAMSU_ROOT="$ROOT" bash "$ROOT/infra/scripts/compose-files.sh")"
read -ra COMPOSE <<<"$compose_files"
STATE_DIR="$ROOT/var/vault"
APPROLE_DIR="$STATE_DIR/approle"
KEYS_DIR="$STATE_DIR/keys"
READINESS_DIR="$ROOT/var/smtp-readiness"
export VAULT_ADDR="${VAULT_ADDR:-http://127.0.0.1:8200}"

fail() { echo "vault_smtp_bootstrap: FAIL — $*" >&2; exit 1; }

# The running Vault is removed only when its successor is on this host.
vault_images="$("${COMPOSE[@]}" config --format json </dev/null | python3 -c '
import json, sys
print("\n".join(sorted({s["image"] for s in json.load(sys.stdin)["services"].values() if s.get("image", "").startswith(("hashicorp/vault:", "ghcr.io/robin-process-co/hamsu-vault:"))})))')" \
  && [[ -n "$vault_images" ]] || fail "the Vault image could not be read from Compose"
# Here under exactly the pinned digest, not only under the same tag.
image_present() {
  local name="${1%%@*}"
  docker image inspect --format '{{join .RepoDigests "\n"}}' "$1" 2>/dev/null </dev/null | grep -qxF "${name%:*}@${1#*@}"
}
# A release pulls an image of the private registry before it comes here, with its sign-in; then nothing is
# pulled. A registry that does not answer for a moment does not end a release, and one that hangs does not
# hold it up.
# All attempts together end at one deadline, because the release has a time limit of its own.
PULL_LIMIT="${VAULT_PULL_LIMIT:-240}" PULL_PAUSE="${VAULT_PULL_PAUSE:-20}"
pull_deadline=$((SECONDS + ${VAULT_PULL_TOTAL:-480}))
for img in $vault_images; do
  [[ "$img" == *@sha256:* ]] || fail "$img is not pinned by digest"
  for attempt in 1 2 3; do
    if image_present "$img"; then break; fi
    [[ "$attempt" == 1 ]] || sleep "$PULL_PAUSE"
    left=$((pull_deadline - SECONDS))
    if (( left <= 0 )); then echo "vault_smtp_bootstrap: no time left to pull $img"; break; fi
    timeout -k 10 "$(( left < PULL_LIMIT ? left : PULL_LIMIT ))" docker pull -q "$img" >/dev/null 2>&1 </dev/null \
      || echo "vault_smtp_bootstrap: attempt $attempt of 3 to pull $img failed, code $?"
  done
  image_present "$img" || fail "cannot pull $img; the running Vault was not touched"
  echo "vault_smtp_bootstrap: present by digest: $img"
done
case "${1:-}" in
  "") ;;
  images) exit 0 ;;
  *) fail "usage: vault-smtp-dev-bootstrap.sh [images]" ;;
esac

mkdir -p "$APPROLE_DIR" "$KEYS_DIR" "$READINESS_DIR"
chmod 700 "$STATE_DIR" "$KEYS_DIR" "$APPROLE_DIR"

echo "vault_smtp_bootstrap: ensuring disable_mlock=true in host config"
python3 - <<'PY'
from pathlib import Path
p = Path("infra/vault/config.hcl")
text = p.read_text(encoding="utf-8")
if "disable_mlock = true" not in text:
    text = text.replace("disable_mlock = false", "disable_mlock = true")
if "disable_mlock = true" not in text:
    text = "ui = true\ndisable_mlock = true\n" + text
p.write_text(text, encoding="utf-8")
print("vault_config_head=")
print("\n".join(p.read_text(encoding="utf-8").splitlines()[:8]))
PY

INIT="$KEYS_DIR/init.json"
vault_exec() {
  "${COMPOSE[@]}" exec -T -e VAULT_ADDR=http://127.0.0.1:8200 vault vault "$@"
}
# One field of Vault's own state: initialized, sealed or version. Fails when Vault gives no answer.
vault_state() {
  local out
  # A sealed or empty Vault ends with code 2 and still answers.
  out="$(vault_exec status -format=json </dev/null 2>/dev/null)" || [[ $? == 2 ]] || return 1
  python3 -c 'import json,sys; print(str(json.load(sys.stdin)[sys.argv[1]]).lower())' "$1" <<<"$out" 2>/dev/null
}
keys_usable() {
  python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); assert d["unseal_keys_b64"][0] and d["root_token"]' "$INIT" 2>/dev/null
}
# Without its key a restarted Vault stays closed: better found while the old one still runs.
[[ ! -e "$INIT" ]] || keys_usable || fail "$INIT cannot be used; nothing was changed"
if [[ "$(vault_state initialized || true)" == true && ! -e "$INIT" ]]; then
  fail "missing $INIT for the running Vault; nothing was changed"
fi

echo "vault_smtp_bootstrap: bringing up vault overlay (force-recreate)"
"${COMPOSE[@]}" stop vault-agent-identity vault >/dev/null 2>&1 || true
"${COMPOSE[@]}" rm -fs vault-agent-identity vault >/dev/null 2>&1 || true
# Remove any leftover containers from prior compose project names that may still hold :8200.
docker ps -aq --filter "name=vault" | xargs -r docker rm -f >/dev/null 2>&1 || true
# Ensure project-prefixed volume exists and is writable (compose project name = hamsu-dev).
read -r project vault_image < <("${COMPOSE[@]}" config --format json </dev/null | python3 -c 'import json,sys; c=json.load(sys.stdin); print(c["name"], c["services"]["vault"]["image"])') \
  && [[ -n "$project" && -n "$vault_image" ]] || fail "the Compose project could not be read"
vol="${project}_vault-data"
docker volume create "$vol" >/dev/null 2>&1 || true
docker run --rm --network none --user 0:0 -v "${vol}:/vault/data" --entrypoint sh "$vault_image" \
  -c "mkdir -p /vault/data && chmod -R a+rwX /vault/data" \
  >/dev/null </dev/null
echo "vault_smtp_bootstrap: vault-data volume prepared ($vol)"
"${COMPOSE[@]}" up -d --force-recreate --no-deps vault

echo "vault_smtp_bootstrap: waiting for vault listener"
initialized=""
for _ in $(seq 1 90); do
  if initialized="$(vault_state initialized)"; then break; fi
  sleep 2
done
if [[ "$initialized" != true && "$initialized" != false ]]; then
  "${COMPOSE[@]}" ps vault || true
  "${COMPOSE[@]}" logs --tail=80 vault || true
  fail "Vault did not become reachable"
fi

if [[ "$initialized" == false ]]; then
  # An empty store beside existing keys means that the data is missing or another volume was mounted.
  [[ ! -e "$INIT" ]] || fail "the store is empty, but $INIT exists. The keys were not touched; look for the data first"
  echo "vault_smtp_bootstrap: initializing file backend (Shamir 1/1 for development)"
  new="$(umask 077; mktemp "$KEYS_DIR/init.new.XXXXXX")"
  if ! vault_exec operator init -key-shares=1 -key-threshold=1 -format=json >"$new" 2>"$KEYS_DIR/init.err" </dev/null; then
    cat "$KEYS_DIR/init.err" >&2 || true
    "${COMPOSE[@]}" logs --tail=80 vault || true
    fail "operator init; an answer of Vault, if any, is in $new"
  fi
  # Never over an existing file: without these keys the store cannot be opened again.
  ln "$new" "$INIT" && rm -f "$new" || fail "the new keys are in $new and could not be stored as $INIT"
fi
[[ -e "$INIT" ]] || fail "missing $INIT for existing Vault volume"
keys_usable || fail "$INIT cannot be used"

UNSEAL=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["unseal_keys_b64"][0])' "$INIT")
ROOT_TOKEN=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["root_token"])' "$INIT")

echo "vault_smtp_bootstrap: unseal (non-destructive)"
printf '%s\n' "$UNSEAL" | "${COMPOSE[@]}" exec -T -e VAULT_ADDR=http://127.0.0.1:8200 vault \
  sh -c 'read -r key && vault operator unseal "$key" >/dev/null' || fail "Vault did not accept its key"
sealed=""
for _ in $(seq 1 30); do sealed="$(vault_state sealed || true)"; [[ "$sealed" != false ]] || break; sleep 1; done
[[ "$sealed" == false ]] || fail "Vault is still sealed"
version="$(vault_state version)" || fail "Vault does not tell its version"
[[ "${vault_image%%@*}" == *"vault:$version" ]] || fail "Vault runs $version, not the pinned image"
echo "vault_smtp_bootstrap: unsealed, version $version"

vault_cli() {
  "${COMPOSE[@]}" exec -T \
    -e VAULT_ADDR=http://127.0.0.1:8200 \
    -e VAULT_TOKEN="$ROOT_TOKEN" \
    vault vault "$@"
}

vault_cli secrets enable -path=secret kv-v2 >/dev/null 2>&1 || true
vault_cli auth enable approle >/dev/null 2>&1 || true

vault_cli policy write admin-smtp-write - <"$ROOT/infra/vault/policies/admin-smtp-write.hcl"
vault_cli policy write identity-smtp-read - <"$ROOT/infra/vault/policies/identity-smtp-read.hcl"

vault_cli write auth/approle/role/admin-smtp \
  token_policies=admin-smtp-write \
  token_ttl=15m token_max_ttl=1h \
  secret_id_ttl=0 >/dev/null

vault_cli write auth/approle/role/identity-smtp \
  token_policies=identity-smtp-read \
  token_ttl=15m token_max_ttl=1h \
  secret_id_ttl=0 >/dev/null

vault_cli read -field=role_id auth/approle/role/admin-smtp/role-id >"$APPROLE_DIR/admin_role_id"
vault_cli write -field=secret_id -f auth/approle/role/admin-smtp/secret-id >"$APPROLE_DIR/admin_secret_id"
vault_cli read -field=role_id auth/approle/role/identity-smtp/role-id >"$APPROLE_DIR/identity_role_id"
vault_cli write -field=secret_id -f auth/approle/role/identity-smtp/secret-id >"$APPROLE_DIR/identity_secret_id"

cp "$APPROLE_DIR/identity_role_id" "$APPROLE_DIR/role_id"
cp "$APPROLE_DIR/identity_secret_id" "$APPROLE_DIR/secret_id"
# Agent / Admin containers must be able to read AppRole files (dir traversable, files readable).
# Do not world-write. Values are role identifiers, not SMTP passwords.
chmod 755 "$APPROLE_DIR"
chmod 644 "$APPROLE_DIR"/*

"${COMPOSE[@]}" up -d vault-agent-identity

# Seed a synthetic value only on a store that has never held one. Every deploy runs this
# script, and the operator's saved SMTP password (Admin → تنظیمات ایمیل) must survive it.
if vault_cli kv metadata get secret/dev/main/smtp >/dev/null 2>&1; then
  echo "vault_smtp_bootstrap: existing SMTP secret kept (not overwritten)"
else
  SYNTH='dev-synthetic-smtp-password-not-real'
  vault_cli kv put secret/dev/main/smtp password="$SYNTH" >/dev/null
  echo "vault_smtp_bootstrap: synthetic SMTP secret seeded on an empty store"
fi

echo "vault_smtp_bootstrap: PASS"
echo "vault_smtp_bootstrap: AppRole files under $APPROLE_DIR (mode 600)"
echo "vault_smtp_bootstrap: recovery material under $KEYS_DIR (offline backup required)"
echo "vault_smtp_bootstrap: SMTP_SECURE_STORAGE_READY remains unset until verify + enable-ready"
unset ROOT_TOKEN UNSEAL
