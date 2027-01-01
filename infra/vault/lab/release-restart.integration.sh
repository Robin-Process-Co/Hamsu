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
PINNED="$(sed -n 's/^ *image: \(ghcr.io\/robin-process-co\/hamsu-vault:.*\)$/\1/p' "$OVERLAY" | head -n1)"
[[ -n "$FORMER" && -n "$PINNED" && "$FORMER" != "$PINNED" ]]
trap '"${C[@]}" down -v >/dev/null 2>&1 || true' EXIT
trap 'echo "failed at line $LINENO" >&2' ERR
FAIL=0
check() { if [[ "$2" == "$3" ]]; then echo "PASS $1"; else echo "FAIL $1: expected [$2], got [$3]"; FAIL=1; fi; }
use() { sed -E "s#ghcr.io/robin-process-co/hamsu-vault:[^ ]+#$1#" "$REPO/docker-compose.vault.yml" >"$OVERLAY"; }
# The answer of the script; its output is shown only when the answer is not the expected one.
restart() { if bash "$HAMSU_ROOT/infra/scripts/vault-smtp-dev-bootstrap.sh" "$@" >"$OUT" 2>&1 </dev/null; then echo done; else echo stopped; fi; }
expect() { local got; got="$(restart "${@:3}")"; check "$1" "$2" "$got"; [[ "$2" == "$got" ]] || tail -n 25 "$OUT"; }
says() { check "$1" yes "$(grep -qF -- "$2" "$OUT" && echo yes || echo no)"; }
container() { "${C[@]}" ps -q vault; }
# The container and its start: a restart keeps the first and changes the second.
running_since() { docker inspect -f '{{.Id}} {{.State.StartedAt}}' "$(container)"; }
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
running="$(running_since)"
# The tag is here with another digest: that is not the pinned image.
docker tag "$FORMER" "${PINNED%@*}"
export VAULT_PULL_PAUSE=1
absent="${PINNED%@*}@sha256:$(printf '0%.0s' {1..64})"
use "$absent"
expect "an image that cannot be fetched stops the release early" stopped images
check "after three attempts" 3 "$(grep -c 'of 3 to pull' "$OUT")"
says "and says that Vault was not touched" "the running Vault was not touched"
expect "and the restart" stopped
says "for the same reason" "cannot pull $absent"
use "${PINNED%@*}"
expect "an image without a digest is refused" stopped images
says "and named" "is not pinned by digest"
# The release signs in only for its own pull; afterwards the image is here and the registry is not asked.
use "$PINNED"
DOCKER_CONFIG="$(mktemp -d)" expect "an image that is here needs no sign-in" done images
check "and no pull" 0 "$(grep -c 'to pull' "$OUT" || true)"
# A registry that fails or hangs: `docker pull` is played, and the image counts as absent until a pull succeeds.
use "$PINNED"
mkdir -p "$RUNNER_TEMP/played"; PULLS="$RUNNER_TEMP/played/pulls"; REAL_DOCKER="$(command -v docker)"; export PULLS REAL_DOCKER
cat >"$RUNNER_TEMP/played/docker" <<'SH'
#!/usr/bin/env bash
case "$1 ${2:-}" in
  "pull "*) echo x >>"$PULLS"; echo "synthetic-network-detail" >&2; [[ "$PLAY" != hang ]] || exec sleep 60; [[ "$(wc -l <"$PULLS")" -ge 3 ]] ;;
  "image inspect") [[ "$PLAY" != hang && "$(wc -l <"$PULLS")" -ge 3 ]] && exec "$REAL_DOCKER" "$@"; exit 1 ;;
  *) exec "$REAL_DOCKER" "$@" ;;
esac
SH
chmod +x "$RUNNER_TEMP/played/docker"
: >"$PULLS"; PLAY=fail PATH="$RUNNER_TEMP/played:$PATH" expect "two failed pulls are repeated" done images
check "until the third succeeds" 3 "$(wc -l <"$PULLS")"
says "and the log names the digest" "present by digest: $PINNED"
says "and each failure with its code" "attempt 2 of 3 to pull $PINNED failed, code 1"
check "but not the text of the failure" 0 "$(grep -c synthetic-network-detail "$OUT" || true)"
: >"$PULLS"; began=$SECONDS
PLAY=hang VAULT_PULL_LIMIT=2 PATH="$RUNNER_TEMP/played:$PATH" expect "a pull that hangs is ended" stopped images
check "in time" yes "$( (( SECONDS - began < 40 )) && echo yes || echo no)"
: >"$PULLS"; began=$SECONDS
PLAY=hang VAULT_PULL_TOTAL=3 PATH="$RUNNER_TEMP/played:$PATH" expect "all attempts together have one deadline" stopped images
check "which ends the first one too" "yes 1" "$( (( SECONDS - began < 30 )) && echo yes || echo no) $(wc -l <"$PULLS")"
check "the running Vault was not touched" "$running" "$(use "$PINNED"; running_since)"
mv "$INIT" "$INIT.away"
expect "a missing key file stops it" stopped
says "and says so" "nothing was changed"
check "the running Vault was not touched then either" "$running" "$(running_since)"
: >"$INIT"
expect "an empty key file stops it" stopped
check "and the running Vault stays" "$running" "$(running_since)"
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
