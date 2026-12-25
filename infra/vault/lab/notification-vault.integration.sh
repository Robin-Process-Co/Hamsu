#!/usr/bin/env bash
# notification-service secrets against the real overlay: the Compose files, policy, Agent
# configuration and provisioning script that are deployed, with a file-backed Vault.
# Synthetic values only, and none is printed. GitHub Actions only: the cleanup removes volumes.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true ]] || { echo "refused: runs in GitHub Actions only" >&2; exit 2; }

REPO="$(cd "$(dirname "$0")/../../.." && pwd)"
export HAMSU_ROOT="$RUNNER_TEMP/notification-vault"
export COMPOSE_PROJECT_NAME=hamsu-notification-lab
export HAMSU_POSTGRES_MAIN_IMAGE=unused HAMSU_POSTGRES_ADMIN_IMAGE=unused
mkdir -p "$HAMSU_ROOT/infra/secrets" "$HAMSU_ROOT/var/vault/keys"
cp "$REPO"/docker-compose.{dev,vault}.yml "$HAMSU_ROOT/"
cp -r "$REPO/infra/vault" "$HAMSU_ROOT/infra/"
C=(docker compose -f "$HAMSU_ROOT/docker-compose.dev.yml" -f "$HAMSU_ROOT/docker-compose.vault.yml")
INIT="$HAMSU_ROOT/var/vault/keys/init.json"
PROVISION=(bash "$REPO/infra/scripts/notification-vault-provision.sh")
trap '"${C[@]}" down -v >/dev/null 2>&1 || true' EXIT

pass() { echo "PASS: $*"; }
fail() { echo "FAIL: $*" >&2; exit 1; }
field() { python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); print(d["root_token"] if sys.argv[2]=="root" else d["unseal_keys_b64"][0])' "$INIT" "$1"; }
v() { docker exec -i -e VAULT_ADDR=http://127.0.0.1:8200 -e VAULT_TOKEN "$("${C[@]}" ps -q vault)" vault "$@"; }
wait_vault() { for _ in $(seq 1 30); do v status >/dev/null 2>&1 </dev/null && return; [[ $? == 2 ]] && return; sleep 1; done; fail "vault not reachable"; }
unseal() { v operator unseal "$(field unseal)" >/dev/null </dev/null; }
file() { "${C[@]}" exec -T vault-agent-notification cat "/run/secrets/$1" </dev/null 2>/dev/null || true; }
sum() { file "$1" | sha256sum | cut -d' ' -f1; }
put_smtp() { printf '{"password":"%s"}' "$1" | v kv put secret/dev/main/smtp - >/dev/null; }
wait_smtp() { local i; for i in $(seq 1 "$2"); do [[ "$(file smtp_password | tr -d '\r\n')" == "$1" ]] && { echo "  rendered after ${i}s"; return; }; sleep 1; done; fail "$3"; }
P1="lab-$(openssl rand -hex 12)" P2="lab-$(openssl rand -hex 12)" P3="lab-$(openssl rand -hex 12)" P4="lab-$(openssl rand -hex 12)"

# ---- Deployed shape -------------------------------------------------------------------------
SMTP_PASSWORD=must-not-reach-notification "${C[@]}" config --format json | python3 -c '
import json, sys
s = json.load(sys.stdin)["services"]
n, a = s["notification-service"], s["vault-agent-notification"]
assert "SMTP_PASSWORD" not in n["environment"], "plaintext SMTP password in the environment"
assert n["environment"]["SMTP_SECRET_BACKEND"] == "vault"
assert not [v for v in n["volumes"] if "infra/secrets" in str(v.get("source"))], "plaintext secret file mounted"
m = {v["target"]: v for v in n["volumes"]}
assert m["/run/vault-secrets"]["read_only"] is True
assert not any("approle" in str(v.get("source")) for v in n["volumes"]), "the service holds a Vault identity"
own = [str(v["source"]) for v in a["volumes"] if "approle" in str(v.get("source"))]
assert len(own) == 1 and own[0].endswith("/var/vault/approle-notification"), own
users = [k for k, x in s.items() if any(v.get("source") == "hamsu-notification-secrets" for v in x.get("volumes") or [])]
assert sorted(users) == ["notification-service", "vault-agent-notification"], users'
pass "no plaintext SMTP source; one read-only secret volume; one AppRole mount"

# ---- Provisioning ----------------------------------------------------------------------------
"${C[@]}" up -d --no-deps vault >/dev/null 2>&1
wait_vault
v operator init -key-shares=1 -key-threshold=1 -format=json </dev/null >"$INIT"
unseal
VAULT_TOKEN=$(field root); export VAULT_TOKEN; echo "::add-mask::$VAULT_TOKEN"
v secrets enable -path=secret kv-v2 >/dev/null </dev/null
v auth enable approle >/dev/null </dev/null
put_smtp "$P1"
printf '{"password":"admin-only"}' | v kv put secret/dev/admin/kyc-command - >/dev/null
# Short tokens, so that the later steps outlive the first token's maximum lifetime.
TOKEN_TTL=15s TOKEN_MAX_TTL=30s "${PROVISION[@]}"
started=$SECONDS
[[ "$(file smtp_password | tr -d '\r\n')" == "$P1" ]] || fail "SMTP password not rendered"
file contact_keys.json | python3 -c '
import base64, json, sys
r = json.load(sys.stdin)
assert set(r) == {"active", "keys", "index"} and r["active"] in r["keys"]
assert all(len(base64.b64decode(k, validate=True)) == 32 for k in [*r["keys"].values(), r["index"]])'
[[ "$("${C[@]}" exec -T vault-agent-notification stat -c %a /run/secrets/smtp_password /run/secrets/contact_keys.json </dev/null | sort -u)" == 400 ]] || fail "file mode"
pass "startup: both files rendered, valid keyring, mode 0400"

# ---- Least privilege --------------------------------------------------------------------------
login() { printf '{"role_id":"%s","secret_id":"%s"}' "$(cat "$HAMSU_ROOT/var/vault/approle-notification/role_id")" "$1" | v write -field=token auth/approle/login -; }
OLD_ID=$(cat "$HAMSU_ROOT/var/vault/approle-notification/secret_id")
T=$(login "$OLD_ID")
caps() { v token capabilities "$T" "$1" </dev/null | tr -d '\r'; }
for path in smtp notification-contact-keys; do
  [[ "$(caps "secret/data/dev/main/$path")" == read ]] || fail "capabilities on $path"
done
for path in secret/data/dev/admin/kyc-command secret/data/dev/main/finnotech/config secret/metadata/dev/main secret/data/hamsu/admin-idp/signing-keys auth/approle/role/notification-runtime/secret-id; do
  [[ "$(caps "$path")" == deny ]] || fail "unexpected access to $path"
done
pass "least privilege: read on two paths, denied elsewhere"

# ---- Contact keyring is created once ------------------------------------------------------------
ring=$(sum contact_keys.json)
"${PROVISION[@]}" --rotate-secret-id
[[ "$(sum contact_keys.json)" == "$ring" ]] || fail "keyring changed by a repeated run"
if login "$OLD_ID" >/dev/null 2>&1; then fail "earlier secret ID still accepted"; fi
login "$(cat "$HAMSU_ROOT/var/vault/approle-notification/secret_id")" >/dev/null || fail "new secret ID refused"
pass "repeated run keeps the keyring; an earlier secret ID is refused after rotation"

before=$(file contact_keys.json)
"${PROVISION[@]}" --rotate-contact-key
printf '%s\0%s' "$before" "$(file contact_keys.json)" 2>/dev/null | python3 -c '
import json, sys
a, b = (json.loads(x) for x in sys.stdin.read().split("\0"))
assert b["active"] == "v2" and b["keys"]["v1"] == a["keys"]["v1"] and b["index"] == a["index"]
assert b["keys"]["v2"] != b["keys"]["v1"]'
pass "contact key rotation keeps older keys and the index key"

# ---- Renewal and rotation without a restart --------------------------------------------------------
TOKEN_TTL=15s TOKEN_MAX_TTL=30s "${PROVISION[@]}"
agent=$("${C[@]}" ps -q vault-agent-notification)
sleep 35
put_smtp "$P2"
wait_smtp "$P2" 100 "rotated password not rendered after the first token expired"
pass "a replaced SMTP password arrives after the first token's maximum lifetime, without a restart"

# ---- Vault unavailable ---------------------------------------------------------------------------
"${C[@]}" stop vault >/dev/null 2>&1
sleep 20
[[ "$(file smtp_password | tr -d '\r\n')" == "$P2" ]] || fail "last value lost while Vault is down"
"${C[@]}" start vault >/dev/null 2>&1
wait_vault
sleep 3
[[ "$(file smtp_password | tr -d '\r\n')" == "$P2" ]] || fail "last value lost while Vault is sealed"
unseal
put_smtp "$P3"
wait_smtp "$P3" 120 "no recovery after Vault was unsealed"
[[ "$("${C[@]}" ps -q vault-agent-notification)" == "$agent" ]] || fail "agent was recreated"
pass "outage and sealed restart: last value kept, recovery without operator action on the agent"

# ---- First start against a sealed Vault: nothing is rendered, nothing is invented --------------------
"${C[@]}" rm -sf vault-agent-notification >/dev/null 2>&1
docker volume rm "${COMPOSE_PROJECT_NAME}_hamsu-notification-secrets" >/dev/null
v operator seal >/dev/null </dev/null
"${C[@]}" up -d --no-deps vault-agent-notification >/dev/null 2>&1
sleep 8
[[ -z "$(file smtp_password)$(file contact_keys.json)" ]] || fail "secrets appeared while Vault was sealed"
if "${PROVISION[@]}" >/dev/null 2>&1; then fail "provisioning succeeded on a sealed Vault"; fi
unseal
wait_smtp "$P3" 90 "no render after unseal"
pass "sealed first start fails closed and completes after unseal"

# ---- Legacy report and disclosure ----------------------------------------------------------------
report() { "${PROVISION[@]}" --legacy-report; }
report | grep -q 'legacy_smtp_file=absent_or_empty' || fail "legacy report: absent"
printf 'dev-smtp-change-me' >"$HAMSU_ROOT/infra/secrets/smtp_password"
report | grep -q 'legacy_smtp_file=placeholder' || fail "legacy report: placeholder"
printf '%s\n' "$P3" >"$HAMSU_ROOT/infra/secrets/smtp_password"
report | grep -q 'legacy_smtp_file=same_as_vault' || fail "legacy report: same"
printf '%s' "$P4" >"$HAMSU_ROOT/infra/secrets/smtp_password"
report | grep -q 'legacy_smtp_file=differs_from_vault' || fail "legacy report: differs"
pass "legacy plaintext file is reported by state only"

logs=$("${C[@]}" logs --no-color vault vault-agent-notification 2>&1)
index=$(file contact_keys.json | python3 -c 'import json,sys; print(json.load(sys.stdin)["index"])')
for value in "$P1" "$P2" "$P3" "$index" "$OLD_ID" "$VAULT_TOKEN"; do
  if grep -qF -- "$value" <<<"$logs"; then fail "a secret value is in a container log"; fi
done
pass "no secret value in Vault or Agent logs"
echo "NOTIFICATION_VAULT_RESULT=PASS seconds=$((SECONDS - started))"
