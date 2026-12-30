#!/usr/bin/env bash
# vault-smtp-dev-bootstrap.sh with the Compose files that are deployed: from the former Vault version to the
# pinned one, and every case in which it must stop. Synthetic values only. GitHub Actions only: the script
# removes every container named like Vault, and the cleanup removes volumes.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true ]] || { echo "refused: runs in GitHub Actions only" >&2; exit 2; }

REPO="$(cd "$(dirname "$0")/../../.." && pwd)"
export HAMSU_ROOT="$RUNNER_TEMP/release-restart" COMPOSE_PROJECT_NAME=hamsu-restart-lab
export HAMSU_POSTGRES_MAIN_IMAGE=unused HAMSU_POSTGRES_ADMIN_IMAGE=unused
mkdir -p "$HAMSU_ROOT/infra/secrets"
cp "$REPO"/docker-compose.{dev,vault}.yml "$HAMSU_ROOT/"
cp -r "$REPO"/infra/{vault,nginx,docker,postgres,scripts} "$HAMSU_ROOT/infra/"
C=(docker compose -f "$HAMSU_ROOT/docker-compose.dev.yml" -f "$HAMSU_ROOT/docker-compose.vault.yml")
OVERLAY="$HAMSU_ROOT/docker-compose.vault.yml"; INIT="$HAMSU_ROOT/var/vault/keys/init.json"; OUT="$RUNNER_TEMP/release-restart.out"
FORMER="$(sed -n 's/^FORMER="\(.*\)"$/\1/p' "$REPO/infra/vault/lab/store-upgrade.integration.sh")"
PINNED="$(sed -n 's/^ *image: \(hashicorp\/vault:.*\)$/\1/p' "$OVERLAY" | head -n1)"
[[ -n "$FORMER" && -n "$PINNED" && "$FORMER" != "$PINNED" ]]
trap '"${C[@]}" down -v >/dev/null 2>&1 || true' EXIT
trap 'echo "failed at line $LINENO" >&2' ERR
FAIL=0
check() { if [[ "$2" == "$3" ]]; then echo "PASS $1"; else echo "FAIL $1: expected [$2], got [$3]"; FAIL=1; fi; }
use() { sed -E "s#hashicorp/vault:[^ ]+#$1#" "$REPO/docker-compose.vault.yml" >"$OVERLAY"; }
# The answer of the script; its output is shown only when the answer is not the expected one.
restart() { if bash "$HAMSU_ROOT/infra/scripts/vault-smtp-dev-bootstrap.sh" "$@" >"$OUT" 2>&1 </dev/null; then echo done; else echo stopped; fi; }
expect() { local got; got="$(restart "${@:3}")"; check "$1" "$2" "$got"; [[ "$2" == "$got" ]] || tail -n 25 "$OUT"; }
says() { check "$1" yes "$(grep -qF -- "$2" "$OUT" && echo yes || echo no)"; }
container() { "${C[@]}" ps -q vault; }
v() { docker exec -i -e VAULT_ADDR=http://127.0.0.1:8200 -e VAULT_TOKEN "$(container)" vault "$@"; }
version() { { v status -format=json </dev/null || true; } | python3 -c 'import json,sys; print(json.load(sys.stdin)["version"])'; }
number() { sed -E 's/^[^:]*:([^@]*)@.*$/\1/' <<<"$1"; }
secret() { VAULT_TOKEN="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["root_token"])' "$1")" v kv get -field=password secret/dev/main/smtp </dev/null; }

# ---- a new host, then a release with the pinned version ----
use "$FORMER"
expect "a new host gets its Vault" done
check "with the former version" "$(number "$FORMER")" "$(version)"
VAULT_TOKEN="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["root_token"])' "$INIT")" v kv put secret/dev/main/smtp password=synthetic-kept >/dev/null </dev/null
keys="$(sha256sum <"$INIT")"
check "the key file is for its owner only" 600 "$(stat -c %a "$INIT")"
use "$PINNED"
expect "the release restarts it with the pinned version" done
check "which runs" "$(number "$PINNED")" "$(version)"
check "the saved secret is still there" synthetic-kept "$(secret "$INIT")"
check "the key file is unchanged" "$keys" "$(sha256sum <"$INIT")"
check "no key is in the output" 0 "$(python3 -c '
import json, sys
d = json.load(open(sys.argv[1])); out = open(sys.argv[2]).read()
print(sum(x in out for x in d["unseal_keys_b64"] + d["unseal_keys_hex"] + [d["root_token"]]))' "$INIT" "$OUT")"

# ---- what must stop while the running Vault stays ----
running="$(container)"
use "hashicorp/vault:0.0.0-none"
expect "an image that cannot be fetched stops the release early" stopped images
expect "and the restart" stopped
check "the running Vault was not touched" "$running" "$(use "$PINNED"; container)"
mv "$INIT" "$INIT.away"
expect "a missing key file stops it" stopped
says "and says so" "nothing was changed"
check "the running Vault was not touched then either" "$running" "$(container)"
: >"$INIT"
expect "an empty key file stops it" stopped
check "and the running Vault stays" "$running" "$(container)"
rm "$INIT"; mv "$INIT.away" "$INIT"

# ---- a key that does not fit ----
cp -p "$INIT" "$INIT.right"
python3 - "$INIT" <<'PY'
import base64, json, os, sys
d = json.load(open(sys.argv[1])); d["unseal_keys_b64"] = [base64.b64encode(os.urandom(32)).decode()]
json.dump(d, open(sys.argv[1], "w"))
PY
expect "a wrong key is not passed over" stopped
says "and named as the reason" "did not accept its key"
cp -p "$INIT.right" "$INIT"
expect "with the right key it opens again" done
check "with the secret in it" synthetic-kept "$(secret "$INIT")"

# ---- an empty store beside existing keys ----
"${C[@]}" rm -fsv vault vault-agent-identity >/dev/null 2>&1; docker volume rm "${COMPOSE_PROJECT_NAME}_vault-data" >/dev/null
expect "an empty store beside existing keys stops it" stopped
says "and says so" "the store is empty"
check "the keys are unchanged" "$keys" "$(sha256sum <"$INIT")"
[[ "$FAIL" == 0 ]] && echo "release-restart: PASS"
exit "$FAIL"
