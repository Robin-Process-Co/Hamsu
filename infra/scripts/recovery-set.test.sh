#!/usr/bin/env bash
# Loses everything and recovers it from one set and the private key: PostgreSQL, uploaded files and Vault,
# all real software in disposable containers. Synthetic data only.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SCRIPT="$ROOT/infra/scripts/recovery-set.sh"
PG="postgres:16.16-alpine@sha256:a21b89cba8b1d2fde2c32d6bf5b50d540ab370ac05e93dfc63ad36a8893341ae"
FILES_IMAGE="$(sed -n 's/^ *image: \(chrislusf\/seaweedfs:.*\)$/\1/p' "$ROOT/docker-compose.dev.yml" | head -n1)"
VAULT_IMAGE="$(sed -n 's/^ *image: \(hashicorp\/vault:.*\)$/\1/p' "$ROOT/docker-compose.vault.yml" | head -n1)"
export HAMSU_RESTORE_PG_IMAGE="$PG"
P="hamsu-set-$$"; WORK="$(mktemp -d)"; OK=0; BAD=0
pass() { OK=$((OK + 1)); echo "PASS $1"; }
bad() { BAD=$((BAD + 1)); echo "FAIL $1"; }
check() { local name="$1"; shift; if "$@"; then pass "$name"; else bad "$name"; fi; }
cleanup() {
  docker ps -aq --filter "name=$P" | xargs -r docker rm -f -v >/dev/null 2>&1 || true
  docker volume ls -q --filter "name=$P" | xargs -r docker volume rm >/dev/null 2>&1 || true
  sudo rm -rf "$WORK"
}
trap cleanup EXIT
until_ok() { local _; for _ in $(seq 90); do if "$@" >/dev/null 2>&1; then return 0; fi; sleep 1; done; echo "not ready: $*" >&2; return 1; }
ip() { docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$1"; }

start_files() { docker run -d --name "$1" -v "$2:/data" "$FILES_IMAGE" server -s3 -dir=/data -ip.bind=0.0.0.0 >/dev/null; until_ok curl -fsS "http://$(ip "$1"):8888/"; }
start_vault() {
  docker run -d --name "$1" --user 0:0 --cap-add IPC_LOCK -e VAULT_ADDR=http://127.0.0.1:8200 -v "$ROOT/infra/vault/config.hcl:/vault/config/config.hcl:ro" \
    -v "$2:/vault/data" --entrypoint vault "$VAULT_IMAGE" server -config=/vault/config/config.hcl >/dev/null
  until_ok curl -sS "http://$(ip "$1"):8200/v1/sys/seal-status"
}
vault_api() { curl -fsS -H "X-Vault-Token: ${TOKEN:-}" "http://$(ip "$1"):8200/v1/$2" "${@:3}"; }
field() { python3 -c 'import json,sys
v = json.load(sys.stdin)
for k in sys.argv[1].split("."): v = v[int(k)] if isinstance(v, list) else v[k]
print(v)' "$1"; }

# ---- a small platform ----
printf 'synthetic-test-only\n' >"$WORK/pgpw"
for who in main:hamsu admin:hamsu_admin; do
  docker run -d --name "$P-pg-${who%%:*}" -e POSTGRES_PASSWORD_FILE=/pw -e POSTGRES_USER="${who##*:}" -e POSTGRES_DB=postgres -v "$WORK/pgpw:/pw:ro" "$PG" >/dev/null
done
# The first start of the image runs a temporary server that listens on its socket only.
until_ok docker exec "$P-pg-main" psql -h 127.0.0.1 -U hamsu -d postgres -c 'SELECT 1'
until_ok docker exec "$P-pg-admin" psql -h 127.0.0.1 -U hamsu_admin -d postgres -c 'SELECT 1'
docker exec -i "$P-pg-main" psql -U hamsu -d postgres -v ON_ERROR_STOP=1 -q <<'SQL'
CREATE TABLE document (storage_key text); INSERT INTO document VALUES ('docs/one.txt');
SQL
docker volume create "$P-files" >/dev/null; docker volume create "$P-vault" >/dev/null
start_files "$P-files-1" "$P-files"
printf 'synthetic document' >"$WORK/one.txt"
until_ok curl -fsS -F "file=@$WORK/one.txt" "http://$(ip "$P-files-1"):8888/docs/"
start_vault "$P-vault-1" "$P-vault"
vault_api "$P-vault-1" sys/init -X PUT -d '{"secret_shares":1,"secret_threshold":1}' >"$WORK/custody.json"
UNSEAL="$(field keys_base64.0 <"$WORK/custody.json")"; TOKEN="$(field root_token <"$WORK/custody.json")"
unseal() { vault_api "$1" sys/unseal -X PUT -d "{\"key\":\"$UNSEAL\"}" >/dev/null; until_ok vault_api "$1" sys/health; }
unseal "$P-vault-1"
vault_api "$P-vault-1" sys/mounts/secret -X POST -d '{"type":"kv"}' >/dev/null
vault_api "$P-vault-1" secret/contact-keys -X PUT -d '{"value":"synthetic-key"}' >/dev/null
# Writes all the time: a dump of a moving database would not match its own row counts.
docker exec "$P-pg-main" psql -U hamsu -d postgres -q -c 'CREATE TABLE ledger (id bigserial)' -c "DO \$\$ BEGIN FOR i IN 1..150 LOOP EXECUTE 'CREATE TABLE many_' || i || ' (id int)'; END LOOP; END \$\$"
docker run -d --name "$P-writer" -v "$WORK/pgpw:/pw:ro" -e DB="$(ip "$P-pg-main")" --entrypoint sh "$PG" \
  -c 'export PGPASSWORD="$(cat /pw)"; while :; do echo "INSERT INTO ledger DEFAULT VALUES;"; done | psql -q -h "$DB" -U hamsu -d postgres' >/dev/null
docker run -d --name "$P-writer-2" --entrypoint sleep "$PG" 100000 >/dev/null
rows() { docker exec "$P-pg-main" psql -U hamsu -d postgres -At -c 'SELECT count(*) FROM ledger'; }
until_ok bash -c '[ "$(docker exec "$1" psql -U hamsu -d postgres -At -c "SELECT count(*) FROM ledger")" -gt 0 ]' _ "$P-pg-main"

HOST="$WORK/host"; mkdir -p "$HOST/infra/secrets" "$HOST/var/vault/keys" "$HOST/var/vault/approle" "$HOST/var/vault/approle-services/competition" \
  "$HOST/infra/recovery" "$HOST/infra/runtime" "$HOST/var/nginx" "$HOST/var/certbot/conf"
printf 'HAMSU_DEPLOYED_REVISION=%s\nMARKER=synthetic\n' "$(printf 'a%.0s' $(seq 40))" >"$HOST/.env"
echo synthetic-secret >"$HOST/infra/secrets/one"; mkdir "$HOST/var/vault/keys.old"; cp "$WORK/custody.json" "$HOST/var/vault/keys.old/"
echo synthetic-role | tee "$HOST/var/vault/approle/role_id" >"$HOST/var/vault/approle-services/competition/role_id"; cp "$WORK/custody.json" "$HOST/var/vault/keys/init.json"

# ---- the recovery key: the private part is never on the host ----
export GNUPGHOME="$WORK/owner"; mkdir -m 700 "$GNUPGHOME"
gpg --batch --quiet --passphrase '' --quick-gen-key 'synthetic recovery' default default never 2>/dev/null
FPR="$(gpg --batch --with-colons --list-keys | awk -F: '$1 == "fpr" { print $10; exit }')"
gpg --batch --quiet --passphrase '' --quick-gen-key 'synthetic signing only' rsa3072 sign never 2>/dev/null
gpg --batch --armor --export 'synthetic signing only' >"$WORK/signing.asc"
gpg --batch --armor --export "$FPR" >"$HOST/infra/recovery/public.asc"

create() {
  env -u GNUPGHOME HAMSU_ROOT="$HOST" HAMSU_PG_MAIN_CONTAINER="$P-pg-main" HAMSU_PG_ADMIN_CONTAINER="$P-pg-admin" HAMSU_FILES_CONTAINER="$P-files-1" \
    HAMSU_VAULT_CONTAINER="$P-vault-1" HAMSU_WRITER_CONTAINERS="$P-writer $P-writer-2" "$@" bash "$SCRIPT" create
}
nothing_paused() { [[ -z "$(docker ps -q --filter "name=$P" --filter status=paused)" ]]; }
nothing_left() { [[ -z "$(find "$HOST/var/backups" -mindepth 1 ! -name '.recovery-set.lock' ! -name 'recovery-*.tar.gpg')" ]]; }
refused() {
  local name="$1" reason="$2" out before after; shift 2
  before="$(ls "$HOST/var/backups" 2>/dev/null | wc -l)"
  if out="$(create "$@" 2>&1)"; then bad "$name: was accepted"; return; fi
  after="$(ls "$HOST/var/backups" 2>/dev/null | wc -l)"
  if grep -q "$reason" <<<"$out" && [[ "$before" == "$after" ]] && nothing_paused && nothing_left; then pass "$name"; else bad "$name"; echo "$out" | tail -3; fi
}

out="$(create 2>&1)" || { echo "$out"; exit 1; }
echo "$out"
SHA="$(sed -n 's/.*sha256=\([^ ]*\).*/\1/p' <<<"$out")"
SET="$HOST/var/backups/$(sed -n 's/.*file=\([^ ]*\).*/\1/p' <<<"$out")"
check "the printed hash is that of the set" [ "$(sha256sum "$SET" | cut -d' ' -f1)" = "$SHA" ]
check "everything runs again" nothing_paused
before="$(rows)"; sleep 1
check "the writer writes again" [ "$(rows)" -gt "$before" ]
check "nothing readable is left on the host" nothing_left
check "Vault stayed unsealed" [ "$(vault_api "$P-vault-1" sys/seal-status | field sealed)" = False ]
check "the set is not readable by others" [ "$(stat -c %a "$SET")" = 600 ]
check "the host cannot open its own set" bash -c '! GNUPGHOME="$1/none" bash "$2" open "$3" "$4" "$1/x" >/dev/null 2>&1' _ "$(mktemp -d -p "$WORK")" "$SCRIPT" "$SET" "$SHA"

mkdir -p "$HOST/var/backups"
refused "no recovery key" "no public recovery key" HAMSU_RECOVERY_PUBLIC_KEY="$WORK/absent.asc"
gpg --batch --armor --export-secret-keys "$FPR" >"$WORK/private.asc"
refused "a private key in place of the public one" "private key" HAMSU_RECOVERY_PUBLIC_KEY="$WORK/private.asc"
refused "a key that cannot encrypt" "cannot encrypt" HAMSU_RECOVERY_PUBLIC_KEY="$WORK/signing.asc"
refused "a service that is not running" "is not running" HAMSU_WRITER_CONTAINERS="$P-absent"
refused "a pause that would take too long" "within 0.01 s\|too long" HAMSU_PAUSE_LIMIT_SECONDS=0.01
refused "too little disk space" "not enough free disk space" HAMSU_DISK_RESERVE_KIB=99999999999999
mv "$HOST/var/nginx" "$HOST/var/nginx-away"
refused "a missing host setting" "host setting is missing: var/nginx"
mv "$HOST/var/nginx-away" "$HOST/var/nginx"
exec 8>"$HOST/var/backups/.recovery-set.lock"; flock 8
refused "a second run at the same time" "another recovery set"
exec 8>&-

# Stops a run while both writers are paused; $1 is the signal, sent twice.
interrupt() {
  local pid _
  create >/dev/null 2>&1 &
  for _ in $(seq 600); do [[ "$(docker ps -q --filter "name=$P-writer" --filter status=paused | wc -l)" -lt 2 ]] || break; sleep 0.05; done
  [[ "$(docker ps -q --filter "name=$P-writer" --filter status=paused | wc -l)" -eq 2 ]] || { echo "nothing was paused"; return 1; }
  pid="$(pgrep -o -f "^bash $SCRIPT create")"
  kill "-$1" "$pid"; sleep 0.2; kill "-$1" "$pid" 2>/dev/null || true
  wait "$!" 2>/dev/null || true
}
check "a run can be interrupted" interrupt TERM
check "two signals leave nothing paused" nothing_paused
check "two signals leave nothing readable" nothing_left
check "a run can be killed" interrupt KILL
check "a killed run leaves services paused (the reason for resume)" bash -c '! "$@"' _ test -z "$(docker ps -q --filter "name=$P" --filter status=paused)"
sleep 5
HAMSU_ROOT="$HOST" bash "$SCRIPT" resume
check "resume continues the services" nothing_paused
check "resume removes the readable files" nothing_left

# Somebody continues a service in the middle of the copy.
( for _ in $(seq 600); do if docker unpause "$P-writer-2" >/dev/null 2>&1; then break; fi; sleep 0.05; done ) &
refused "a service continued during the copy" "during the copy"
wait "$!" || true

docker pause "$P-writer" >/dev/null
if out="$(create 2>&1)"; then bad "a service somebody else paused: accepted"; else
  check "a service somebody else paused is left as it is" [ "$(docker inspect -f '{{.State.Status}}' "$P-writer")" = paused ]; fi
docker unpause "$P-writer" >/dev/null

python3 - "$SET" "$WORK/damaged.gpg" <<'PY'
import sys
b = bytearray(open(sys.argv[1], "rb").read()); b[len(b) // 2] ^= 1; open(sys.argv[2], "wb").write(b)
PY
check "another set than the expected one is refused" bash -c '! bash "$1" open "$2" "$3" "$4" >/dev/null 2>&1' _ "$SCRIPT" "$WORK/damaged.gpg" "$SHA" "$WORK/damaged"
check "a damaged set is refused and leaves nothing" bash -c '! bash "$1" open "$2" "$(sha256sum "$2" | cut -d" " -f1)" "$3" >/dev/null 2>&1 && [ ! -e "$3" ]' _ "$SCRIPT" "$WORK/damaged.gpg" "$WORK/damaged"

# ---- everything is lost; the set and the custody remain ----
cp "$SET" "$WORK/kept.gpg"
docker rm -f -v "$P-pg-main" "$P-pg-admin" "$P-files-1" "$P-vault-1" "$P-writer" "$P-writer-2" >/dev/null
docker volume rm "$P-files" "$P-vault" >/dev/null
sudo rm -rf "$HOST"
bash "$SCRIPT" open "$WORK/kept.gpg" "$SHA" "$WORK/opened"
O="$WORK/opened"
check "the databases are restored" env HAMSU_RESTORE_CONFIRM=1 HAMSU_BACKUP_DIR="$O/postgres" HAMSU_BACKUP_PASSPHRASE_FILE="$O/postgres.passphrase" \
  bash "$ROOT/infra/scripts/network-hardening-restore-verify.sh"
for part in files vault; do
  docker volume create "$P-new-$part" >/dev/null
  docker run --rm -i --network none -v "$P-new-$part:/to" "$PG" tar -C /to -xf - <"$O/$part.tar"
done
start_files "$P-files-2" "$P-new-files"
until_ok curl -fsS "http://$(ip "$P-files-2"):8888/docs/one.txt"
check "the uploaded file is back" [ "$(curl -fsS "http://$(ip "$P-files-2"):8888/docs/one.txt")" = "synthetic document" ]
start_vault "$P-vault-2" "$P-new-vault"
check "the restored Vault is sealed" [ "$(vault_api "$P-vault-2" sys/seal-status | field sealed)" = True ]
unseal "$P-vault-2"
check "the key in custody opens it and the secret is back" [ "$(vault_api "$P-vault-2" secret/contact-keys | field data.value)" = synthetic-key ]
tar -tf "$O/settings.tar" >"$WORK/settings.txt"
check "the settings are in the set" grep -qx 'infra/secrets/one' "$WORK/settings.txt"
check "the access files of every service are in the set" grep -qx 'var/vault/approle-services/competition/role_id' "$WORK/settings.txt"
check "the Vault keys are not in the set" bash -c '! grep -rqF -- "$1" "$2" && ! grep -q "vault/keys" "$3" && ! tar -xOf "$2/settings.tar" | grep -qF -- "$1"' _ "$UNSEAL" "$O" "$WORK/settings.txt"
check "the set names the deployed commit" [ "$(field commit <"$O/set.json")" = "$(printf 'a%.0s' $(seq 40))" ]

echo "results pass=$OK fail=$BAD"
[[ "$BAD" -eq 0 ]]
