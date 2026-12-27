#!/usr/bin/env bash
# notification-service secrets in Vault. Authorized Linux host only. Idempotent; no value is printed.
#
#   1. Policy notification-runtime-read and AppRole notification-runtime.
#   2. Contact-encryption keyring secret/dev/main/notification-contact-keys, created ONCE. Losing or
#      replacing it makes stored contacts unreadable, so creation is check-and-set on version 0.
#   3. AppRole files in var/vault/approle-notification: outside var/vault/approle, which other
#      containers mount whole.
#   4. vault-agent-notification, then a wait until both files are rendered.
#
# The SMTP password is only read (Admin writes it, D-128); this script never creates or changes it.
#
# Options:
#   --rotate-contact-key   add an encryption key and make it active; older keys and `index` stay
#   --rotate-secret-id     issue a new AppRole secret ID, then destroy every earlier one
#   --legacy-report        read-only: compare infra/secrets/smtp_password with the Vault value; exits
set -euo pipefail

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
COMPOSE="$(HAMSU_ROOT="$ROOT" bash "$(dirname "${BASH_SOURCE[0]}")/compose-files.sh")"
APPROLE_DIR="$ROOT/var/vault/approle-notification"
KEYS_PATH="secret/dev/main/notification-contact-keys"
ROLE="auth/approle/role/notification-runtime"
# Shorter values are for isolated verification only.
TOKEN_TTL="${TOKEN_TTL:-15m}"
TOKEN_MAX_TTL="${TOKEN_MAX_TTL:-1h}"

ROTATE_KEY=0 ROTATE_ID=0 LEGACY=0
for arg in "$@"; do
  case "$arg" in
    --rotate-contact-key) ROTATE_KEY=1 ;;
    --rotate-secret-id) ROTATE_ID=1 ;;
    --legacy-report) LEGACY=1 ;;
    *) echo "notification_vault_provision: unknown option $arg" >&2; exit 2 ;;
  esac
done
log() { echo "notification_vault_provision: $*"; }
fail() { echo "notification_vault_provision: FAIL — $*" >&2; exit 1; }

if [[ -z "${VAULT_TOKEN:-}" ]]; then
  INIT="$ROOT/var/vault/keys/init.json"
  [[ -r "$INIT" ]] || fail "VAULT_TOKEN unset and $INIT unreadable"
  VAULT_TOKEN=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["root_token"])' "$INIT")
fi
# Passed by name, so the token is in no process list.
export VAULT_TOKEN
VAULT_CID=$($COMPOSE ps -q vault)
[[ -n "$VAULT_CID" ]] || fail "vault container not found"
vault_cli() { docker exec -i -e VAULT_ADDR=http://127.0.0.1:8200 -e VAULT_TOKEN "$VAULT_CID" vault "$@"; }
vault_cli status >/dev/null 2>&1 </dev/null || fail "vault sealed or unreachable"

if [[ "$LEGACY" == 1 ]]; then
  vault_cli kv get -field=password secret/dev/main/smtp </dev/null | python3 -c '
import hmac, pathlib, sys
stored = sys.stdin.read().strip("\r\n")
path = pathlib.Path(sys.argv[1])
legacy = path.read_text().strip("\r\n") if path.is_file() else ""
if not legacy: state = "absent_or_empty"
elif legacy == "dev-smtp-change-me": state = "placeholder"
elif hmac.compare_digest(legacy.encode(), stored.encode()): state = "same_as_vault"
else: state = "differs_from_vault"
print("notification_vault_provision: legacy_smtp_file=" + state)' "$ROOT/infra/secrets/smtp_password"
  exit 0
fi

vault_cli policy write notification-runtime-read - <"$ROOT/infra/vault/policies/notification-runtime-read.hcl" >/dev/null
vault_cli write "$ROLE" token_policies=notification-runtime-read \
  token_ttl="$TOKEN_TTL" token_max_ttl="$TOKEN_MAX_TTL" secret_id_ttl=0 </dev/null >/dev/null
log "policy=written approle=notification-runtime"

# ---- Contact keyring -------------------------------------------------------------------------
# cas=0 is refused by Vault itself when any version exists, whatever this script believes.
if vault_cli kv metadata get "$KEYS_PATH" </dev/null >/dev/null 2>&1; then
  vault_cli kv get -field=active "$KEYS_PATH" </dev/null >/dev/null 2>&1 \
    || fail "keyring metadata exists but its current version is unreadable; restore it, do not recreate"
  log "contact_keys=kept"
else
  python3 -c '
import base64, json, secrets
key = lambda: base64.b64encode(secrets.token_bytes(32)).decode()
print(json.dumps({"active": "v1", "keys": {"v1": key()}, "index": key()}))' \
    | vault_cli kv put -cas=0 "$KEYS_PATH" - >/dev/null || fail "contact keyring not created"
  log "contact_keys=created"
fi
vault_cli kv metadata put -cas-required=true "$KEYS_PATH" </dev/null >/dev/null

# Magfa credentials: an empty entry, so the Agent renders "not configured". Admin writes the
# values; this script never changes an existing entry.
if ! vault_cli kv metadata get secret/dev/main/magfa </dev/null >/dev/null 2>&1; then
  vault_cli kv put -cas=0 secret/dev/main/magfa domain= username= password= </dev/null >/dev/null \
    || fail "empty Magfa entry not created"
fi

if [[ "$ROTATE_KEY" == 1 ]]; then
  version=$(vault_cli kv get -format=json "$KEYS_PATH" </dev/null \
    | python3 -c 'import json,sys; print(json.load(sys.stdin)["data"]["metadata"]["version"])')
  vault_cli kv get -format=json "$KEYS_PATH" </dev/null | python3 -c '
import base64, json, secrets, sys
ring = json.load(sys.stdin)["data"]["data"]
name = "v%d" % (max(int(k[1:]) for k in ring["keys"]) + 1)
ring["keys"][name] = base64.b64encode(secrets.token_bytes(32)).decode()
ring["active"] = name
print(json.dumps(ring))' | vault_cli kv put -cas="$version" "$KEYS_PATH" - >/dev/null || fail "contact key not rotated"
  log "contact_keys=rotated index=unchanged"
fi

# ---- AppRole files and Agent -----------------------------------------------------------------
umask 077
mkdir -p "$APPROLE_DIR"
chmod 0700 "$APPROLE_DIR"
vault_cli read -field=role_id "$ROLE/role-id" </dev/null >"$APPROLE_DIR/role_id.next"
mv -f "$APPROLE_DIR/role_id.next" "$APPROLE_DIR/role_id"
old_accessors=""
if [[ "$ROTATE_ID" == 1 ]]; then
  old_accessors=$(vault_cli list -format=json "$ROLE/secret-id" </dev/null 2>/dev/null \
    | python3 -c 'import json,sys; print("\n".join(json.loads(sys.stdin.read() or "[]")))' || true)
fi
if [[ "$ROTATE_ID" == 1 || ! -s "$APPROLE_DIR/secret_id" ]]; then
  vault_cli write -field=secret_id -f "$ROLE/secret-id" </dev/null >"$APPROLE_DIR/secret_id.next"
  mv -f "$APPROLE_DIR/secret_id.next" "$APPROLE_DIR/secret_id"
  log "secret_id=issued"
fi
$COMPOSE up -d --force-recreate --no-deps vault-agent-notification >/dev/null 2>&1 || fail "agent did not start"
for accessor in $old_accessors; do
  vault_cli write "$ROLE/secret-id-accessor/destroy" secret_id_accessor="$accessor" </dev/null >/dev/null
done
[[ -z "$old_accessors" ]] || log "secret_id=earlier_ones_destroyed"

# Files of an earlier run survive in the volume, so the rendered values are compared with Vault.
rendered() { $COMPOSE exec -T vault-agent-notification cat "/run/secrets/$1" </dev/null 2>/dev/null || true; }
# Prints the names of the files that differ, never a value.
matches_vault() {
  python3 -c '
import json, sys
smtp, ring, magfa, stored_smtp, stored_ring, stored_magfa = sys.stdin.read().split("\0")
def same(text, stored):
    try:
        return json.loads(text) == json.loads(stored)["data"]["data"]
    except (ValueError, KeyError):
        return False
wrong = []
if not smtp.strip() or smtp.strip("\r\n") != stored_smtp.strip("\r\n"): wrong.append("smtp_password")
if not same(ring, stored_ring): wrong.append("contact_keys.json")
if not same(magfa, stored_magfa): wrong.append("magfa.json")
print(" ".join(wrong))
raise SystemExit(1 if wrong else 0)' < <(
    rendered smtp_password; printf '\0'
    rendered contact_keys.json; printf '\0'
    rendered magfa.json; printf '\0'
    vault_cli kv get -field=password secret/dev/main/smtp </dev/null; printf '\0'
    vault_cli kv get -format=json "$KEYS_PATH" </dev/null; printf '\0'
    vault_cli kv get -format=json secret/dev/main/magfa </dev/null
  ) 2>/dev/null
}
differing=""
for _ in $(seq 1 30); do
  if differing=$(matches_vault); then
    log "PASS (rendered files match Vault; the service reads them on use)"
    exit 0
  fi
  sleep 1
done
fail "rendered files do not match Vault after 30 attempts: ${differing:-unknown} (is secret/dev/main/smtp present?)"
