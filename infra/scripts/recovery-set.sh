#!/usr/bin/env bash
# One complete, encrypted recovery set (Decision D-187, Docs/proposals/backup-restore-design.md).
#
#   recovery-set.sh create                 on the host, as root. Nothing calls it automatically yet.
#   recovery-set.sh open <set> <new dir>   anywhere the private recovery key is in the GnuPG key ring
#
# A set holds both PostgreSQL servers, the uploaded files, the Vault data and the host settings. It is
# encrypted to the public recovery key; this host cannot open it again. The keys that unseal Vault are
# never in a set: they are in the owner's custody.
#
# Encryption hides a set and shows damage. It does not prove who made it, because the key is public:
# compare the SHA-256 printed by `create` with the copy before trusting it.
set -euo pipefail
umask 077

fail() { echo "recovery_set: FAIL — $*" >&2; exit 1; }

list_files() { (cd "$1" && find . -type f ! -name SHA256SUMS | LC_ALL=C sort); }

open_set() {
  local set="$1" dir="$2"
  [[ -f "$set" ]] || fail "no such set"
  [[ ! -e "$dir" ]] || fail "the target directory exists already"
  mkdir -p "$dir"
  gpg --batch --quiet --decrypt "$set" | tar -C "$dir" --no-same-owner -xf - || fail "the set could not be opened"
  [[ -f "$dir/SHA256SUMS" && -f "$dir/set.json" ]] || fail "the set is incomplete"
  (cd "$dir" && sha256sum --quiet --strict -c SHA256SUMS >/dev/null 2>&1) || fail "a part of the set is damaged or missing"
  [[ "$(list_files "$dir")" == "$(sed -E 's/^[0-9a-f]{64}  //' "$dir/SHA256SUMS")" ]] || fail "the set holds a part it does not list"
  echo "recovery_set: OPENED id=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["id"])' "$dir/set.json")"
}

case "${1:-}" in
  open) [[ $# -eq 3 ]] || fail "usage: open <set> <new directory>"; open_set "$2" "$3"; exit 0 ;;
  create) ;;
  *) fail "usage: create | open <set> <new directory>" ;;
esac

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
HERE="$(cd "$(dirname "$0")" && pwd)"
BASE="${HAMSU_BACKUP_BASE:-$ROOT/var/backups}"
KEY="${HAMSU_RECOVERY_PUBLIC_KEY:-$ROOT/infra/recovery/public.asc}"
MAIN="${HAMSU_PG_MAIN_CONTAINER:-hamsu-dev-postgres-1}"
ADMIN="${HAMSU_PG_ADMIN_CONTAINER:-hamsu-dev-postgres-admin-1}"
FILES="${HAMSU_FILES_CONTAINER:-hamsu-dev-minio-1}"
VAULT="${HAMSU_VAULT_CONTAINER:-hamsu-dev-vault-1}"
read -r -a WRITERS <<<"${HAMSU_WRITER_CONTAINERS-hamsu-dev-identity-service-1 hamsu-dev-config-service-1 hamsu-dev-opportunity-service-1 hamsu-dev-competition-service-1 hamsu-dev-contract-service-1 hamsu-dev-notification-service-1}"
# Longer than a broker heartbeat, a pause would cost the services their connections.
PAUSE_LIMIT="${HAMSU_PAUSE_LIMIT_SECONDS:-45}"
# Host settings, relative to ROOT. The unseal keys (var/vault/keys) are left out on purpose.
SETTINGS=(.env infra/secrets infra/runtime var/nginx var/certbot/conf var/vault/approle var/vault/approle-notification)

command -v gpg >/dev/null || fail "gpg is not installed"
[[ -s "$KEY" ]] || fail "there is no public recovery key"
[[ -f "$ROOT/.env" ]] || fail "the host settings are missing"

WORK=""; PAUSED=()
resume() {
  local c left=()
  for c in ${PAUSED[@]+"${PAUSED[@]}"}; do docker unpause "$c" >/dev/null 2>&1 || left+=("$c"); done
  PAUSED=()
  [[ ${#left[@]} -eq 0 ]] || { echo "recovery_set: still paused, run docker unpause: ${left[*]}" >&2; return 1; }
}
finish() {
  local code=$?
  trap - EXIT
  resume || code=1
  [[ -z "$WORK" ]] || rm -rf "$WORK"
  exit "$code"
}
trap finish EXIT
trap 'exit 143' INT TERM HUP
pause() {
  # Recorded first: an interruption between the two must not leave the container paused.
  PAUSED+=("$1"); docker pause "$1" >/dev/null || fail "could not pause $1"
}

for c in "$MAIN" "$ADMIN" "$FILES" "$VAULT" ${WRITERS[@]+"${WRITERS[@]}"}; do
  [[ "$(docker inspect -f '{{.State.Status}}' "$c" 2>/dev/null)" == running ]] || fail "$c is not running"
done

mkdir -p "$BASE"
exec 9>"$BASE/.recovery-set.lock"
flock -n 9 || fail "another recovery set is being made"
WORK="$(mktemp -d "$BASE/.recovery-set.XXXXXX")"
RING="$WORK/ring"; SET="$WORK/set"; mkdir "$RING" "$SET"

# Exactly one key that can encrypt. The key itself is changed only by a reviewed change of the repository.
colons="$(gpg --batch --homedir "$RING" --with-colons --show-keys "$KEY" 2>/dev/null)" || fail "the recovery key is not readable"
! grep -q '^sec' <<<"$colons" || fail "the recovery key file holds a private key"
[[ "$(grep -c '^pub' <<<"$colons")" -eq 1 ]] || fail "the recovery key file must hold exactly one key"
awk -F: '$1 == "pub" { ok = $12 ~ /E/ && $2 !~ /[redi]/ } END { exit !ok }' <<<"$colons" || fail "the recovery key cannot encrypt or is no longer valid"
FPR="$(awk -F: '$1 == "fpr" { print $10; exit }' <<<"$colons")"
gpg --batch --quiet --homedir "$RING" --import "$KEY" 2>/dev/null || fail "the recovery key could not be read"

# The files of a container's data directory, read by a helper that cannot write or reach a network.
helper() {
  local container="$1"; shift
  docker run --rm --network none --user 0:0 --volumes-from "$container:ro" --entrypoint "$1" "$(docker inspect -f '{{.Image}}' "$container")" "${@:2}"
}
db_kib() { docker exec "$1" psql -U "$2" -d postgres -At -c "SELECT COALESCE(sum(pg_database_size(oid)), 0)::bigint / 1024 FROM pg_database"; }
need=$(( ($(db_kib "$MAIN" "${HAMSU_PG_MAIN_USER:-hamsu}") + $(db_kib "$ADMIN" "${HAMSU_PG_ADMIN_USER:-hamsu_admin}")) * 4 \
  + ($(helper "$FILES" du -sk /data | cut -f1) + $(helper "$VAULT" du -sk /vault/data | cut -f1)) * 2 ))
free=$(df -Pk "$BASE" | awk 'NR==2 { print $4 }')
[[ "$free" -gt "$need" ]] || fail "not enough free disk space (need ${need} KiB, have ${free} KiB)"

ID="$(date -u +%Y%m%dT%H%M%SZ)"
# The dumps have a passphrase of their own that travels inside the set.
python3 -c 'import secrets; print(secrets.token_urlsafe(48))' >"$SET/postgres.passphrase"
export HAMSU_BACKUP_PASSPHRASE_FILE="$SET/postgres.passphrase" HAMSU_BACKUP_DIR="$SET/postgres"
export HAMSU_BACKUP_CONFIRM=1 HAMSU_RESTORE_CONFIRM=1

started=$SECONDS
for c in ${WRITERS[@]+"${WRITERS[@]}"}; do pause "$c"; done
timeout "$PAUSE_LIMIT" bash "$HERE/network-hardening-backup.sh" >"$WORK/dump.log" 2>&1 \
  || fail "the databases could not be dumped within ${PAUSE_LIMIT} s"
# Files after the databases: every stored document row then has its file.
pause "$FILES"
left=$(( PAUSE_LIMIT - (SECONDS - started) )); [[ "$left" -gt 0 ]] || fail "the pause took too long"
export -f helper
FILES="$FILES" timeout "$left" bash -c 'helper "$FILES" tar -C /data -cf - .' >"$SET/files.tar" || fail "the uploaded files could not be copied in time"
resume || fail "the services could not be continued"
paused_seconds=$(( SECONDS - started ))

# Vault writes one file per entry. Paused, it is in the state of a sudden stop, and it stays unsealed.
pause "$VAULT"
VAULT="$VAULT" timeout "$PAUSE_LIMIT" bash -c 'helper "$VAULT" tar -C /vault/data -cf - .' >"$SET/vault.tar" || fail "the Vault data could not be copied in time"
resume || fail "Vault could not be continued"

present=()
for p in "${SETTINGS[@]}"; do [[ ! -e "$ROOT/$p" ]] || present+=("$p"); done
tar -C "$ROOT" -cf "$SET/settings.tar" "${present[@]}"

# The copy is proven before it is encrypted: afterwards this host cannot read it.
bash "$HERE/network-hardening-restore-verify.sh" >"$WORK/restore.log" 2>&1 || fail "the dumps could not be restored in isolation"

commit="$(sed -n 's/^HAMSU_DEPLOYED_REVISION=\([0-9a-f]\{40\}\)$/\1/p' "$ROOT/.env" | tail -n1)"
python3 - "$SET/set.json" "$ID" "${commit:-unknown}" "$paused_seconds" "${present[@]}" <<'PY'
import json, sys
path, ident, commit, paused, *settings = sys.argv[1:]
json.dump({"format": 1, "id": ident, "commit": commit, "paused_seconds": int(paused), "settings": settings,
           "not_included": ["Vault unseal keys", "broker messages", "Redis"]}, open(path, "w"), indent=2)
PY
(cd "$SET" && list_files . | xargs -d '\n' sha256sum >SHA256SUMS)

OUT="$BASE/recovery-$ID.tar.gpg"
[[ ! -e "$OUT" ]] || fail "a set with this name exists"
tar -C "$SET" -cf - . | gpg --batch --quiet --homedir "$RING" --trust-model always --recipient "$FPR" --output "$WORK/out.gpg" --encrypt \
  || fail "the set could not be encrypted"
sync "$WORK/out.gpg"
mv "$WORK/out.gpg" "$OUT"
echo "recovery_set: CREATED file=$(basename "$OUT") sha256=$(sha256sum "$OUT" | cut -d' ' -f1) kib=$(du -k "$OUT" | cut -f1) key=$FPR paused_seconds=$paused_seconds dumps=restored"
