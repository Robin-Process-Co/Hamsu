#!/usr/bin/env bash
# One complete, encrypted recovery set (Decision D-187, Docs/proposals/backup-restore-design.md).
#
#   recovery-set.sh create                          on the host, as root. Nothing calls it automatically yet.
#   recovery-set.sh resume                          after a killed run: continues what it paused, removes its files
#   recovery-set.sh open <set> <sha256> <new dir>   anywhere the private recovery key is in the GnuPG key ring
#
# A set holds both PostgreSQL servers, the uploaded files, the Vault data and the host settings. It is
# encrypted to the public recovery key; this host cannot open it again. The keys that unseal Vault are
# never in a set: they are in the owner's custody.
#
# Encryption hides a set and shows damage. It does not prove who made it, because the key is public:
# `open` therefore demands the SHA-256 that `create` printed.
set -euo pipefail
umask 077

fail() { echo "recovery_set: FAIL — $*" >&2; exit 1; }

list_files() { (cd "$1" && find . -type f ! -name SHA256SUMS | LC_ALL=C sort); }

open_set() {
  local set="$1" expected="$2" dir="$3"
  [[ -f "$set" ]] || fail "no such set"
  [[ "$(sha256sum "$set" | cut -d' ' -f1)" == "$expected" ]] || fail "this is not the set with that SHA-256"
  [[ ! -e "$dir" ]] || fail "the target directory exists already"
  mkdir -p "$dir"
  refuse() { rm -rf "$dir"; fail "$1"; }
  gpg --batch --quiet --decrypt "$set" | tar -C "$dir" --no-same-owner -xf - || refuse "the set could not be opened"
  [[ -z "$(find "$dir" ! -type f ! -type d)" ]] || refuse "the set holds something other than files"
  [[ -f "$dir/SHA256SUMS" && -f "$dir/set.json" ]] || refuse "the set is incomplete"
  (cd "$dir" && sha256sum --quiet --strict -c SHA256SUMS >/dev/null 2>&1) || refuse "a part of the set is damaged or missing"
  [[ "$(list_files "$dir")" == "$(sed -E 's/^[0-9a-f]{64}  //' "$dir/SHA256SUMS")" ]] || refuse "the set holds a part it does not list"
  echo "recovery_set: OPENED id=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["id"])' "$dir/set.json")"
}

case "${1:-}" in
  open) [[ $# -eq 4 ]] || fail "usage: open <set> <sha256> <new directory>"; open_set "$2" "$3" "$4"; exit 0 ;;
  create | resume) ;;
  *) fail "usage: create | resume | open <set> <sha256> <new directory>" ;;
esac

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
HERE="$(cd "$(dirname "$0")" && pwd)"
BASE="${HAMSU_BACKUP_BASE:-$ROOT/var/backups}"
KEY="${HAMSU_RECOVERY_PUBLIC_KEY:-$ROOT/infra/recovery/public.asc}"
MAIN="${HAMSU_PG_MAIN_CONTAINER:-hamsu-dev-postgres-1}"
ADMIN="${HAMSU_PG_ADMIN_CONTAINER:-hamsu-dev-postgres-admin-1}"
FILES="${HAMSU_FILES_CONTAINER:-hamsu-dev-minio-1}"
FILES_VOLUME="${HAMSU_FILES_VOLUME:-hamsu-dev_minio-data}"
VAULT="${HAMSU_VAULT_CONTAINER:-hamsu-dev-vault-1}"
read -r -a WRITERS <<<"${HAMSU_WRITER_CONTAINERS-hamsu-dev-identity-service-1 hamsu-dev-config-service-1 hamsu-dev-opportunity-service-1 hamsu-dev-competition-service-1 hamsu-dev-contract-service-1 hamsu-dev-notification-service-1 hamsu-dev-admin-panel-1 hamsu-dev-keycloak-1 hamsu-dev-keycloak-admin-1}"
# Longer than a broker heartbeat, a pause would cost the services their connections.
PAUSE_LIMIT="${HAMSU_PAUSE_LIMIT_SECONDS:-45}"
RESERVE_KIB="${HAMSU_DISK_RESERVE_KIB:-1048576}"
# Host settings, relative to ROOT. Of var/vault only the access files: the unseal keys stay with the owner
# alone, and the Vault agents write their own files again.
SETTINGS=(.env infra/secrets infra/runtime var/nginx var/certbot/conf var/vault/approle)
# var/deploy-target exists on every host but a development one, and decides which environment it is.
for p in "$ROOT"/var/deploy-target "$ROOT"/var/vault/approle-*; do [[ ! -e "$p" ]] || SETTINGS+=("${p#"$ROOT"/}"); done

mkdir -p "$BASE"
exec 9>"$BASE/.recovery-set.lock"
# deploy-vps.yml takes the same lock before it records a new revision.
flock -n 9 || fail "another recovery set is being made, or a release is running"

# Names of paused containers, on disk: a killed run cannot continue them itself.
STATE="$BASE/.recovery-set.paused"
WORK=""; export HELPER="hamsu-recovery-helper-$$"
# Fails when Docker does not answer: only then is a container that is not listed really gone.
state_of() {
  local all state
  # Held back until it succeeds: for a container that does not exist, Docker prints an empty line.
  state="$(docker inspect -f '{{.State.Status}}' "$1" 2>/dev/null)" && { echo "$state"; return; }
  all="$(docker ps -a --format '{{.Names}}' 2>/dev/null)" && ! grep -qxF -- "$1" <<<"$all" && echo gone
}
# Before anything continues: a service that ran during the copy makes the set inconsistent.
still_paused() {
  local c
  while read -r c; do [[ "$(state_of "$c")" == paused ]] || return 1; done <"$STATE"
}
continue_all() {
  local c state left=()
  [[ -f "$STATE" ]] || return 0
  while read -r c; do
    state="$(state_of "$c")" || { left+=("$c"); continue; }
    [[ "$state" != paused ]] || docker unpause "$c" >/dev/null 2>&1 || left+=("$c")
  done <"$STATE"
  [[ ${#left[@]} -eq 0 ]] || { echo "recovery_set: still paused, run docker unpause: ${left[*]}" >&2; return 1; }
  rm -f "$STATE"
}
clean_up_killed_run() {
  continue_all || fail "a killed run left services paused"
  find "$BASE" -mindepth 1 -maxdepth 1 -type d -name '.recovery-set.??????' -exec rm -rf {} +
}
clean_up_killed_run
[[ "$1" != resume ]] || { echo "recovery_set: RESUMED"; exit 0; }

command -v gpg >/dev/null || fail "gpg is not installed"
[[ -s "$KEY" ]] || fail "there is no public recovery key"
for p in "${SETTINGS[@]}"; do [[ -e "$ROOT/$p" ]] || fail "a host setting is missing: $p"; done
revision() { sed -n 's/^HAMSU_DEPLOYED_REVISION=\([0-9a-f]\{40\}\)$/\1/p' "$ROOT/.env" | tail -n1; }
COMMIT="$(revision)"
[[ -n "$COMMIT" ]] || fail "the deployed revision is not recorded"
# A release records its revision before it replaces the services. One that ended early leaves settings of the
# new revision beside services and data of the old one, and a second attempt does not change the record.
one_state() {
  local c rev
  [[ ! -e "$ROOT/var/release-unfinished" ]] || fail "a release has not finished"
  [[ "$(revision)" == "$COMMIT" ]] || fail "a release ran at the same time"
  for c in ${WRITERS[@]+"${WRITERS[@]}"}; do
    rev="$(docker inspect -f '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "$c" 2>/dev/null)" || fail "$c is not running"
    # The identity servers are not built from this repository. Their images name another project or nothing.
    [[ "$c" == *keycloak* || "$rev" == "$COMMIT" ]] || fail "$c runs another revision than the one recorded, or names none"
  done
}

finish() {
  local code=$?
  # A second signal must not stop the clean-up half way.
  trap '' INT TERM HUP
  trap - EXIT
  docker rm -f "$HELPER" >/dev/null 2>&1 || true
  continue_all || code=1
  [[ -z "$WORK" ]] || rm -rf "$WORK"
  exit "$code"
}
trap finish EXIT
trap 'exit 143' INT TERM HUP
pause() {
  # Recorded first: an interruption between the two must not leave the container paused.
  echo "$1" >>"$STATE"; docker pause "$1" >/dev/null || fail "could not pause $1"
}

# A host where the file store was never started has no uploaded files, and its set says so. A store that is
# gone while its volume still holds something is a fault: then the set would silently miss files.
no_file_store() {
  local volumes left
  [[ "$(state_of "$FILES")" == gone ]] || return 1
  volumes="$(docker volume ls -q)" || return 1
  grep -qxF -- "$FILES_VOLUME" <<<"$volumes" || return 0
  left="$(docker run --rm --init --name "$HELPER" --network none --user 0:0 -v "$FILES_VOLUME:/files:ro,nocopy" --entrypoint find \
    "$(docker inspect -f '{{.Image}}' "$VAULT")" /files -mindepth 1)" && [[ -z "$left" ]]
}
STORE=("$FILES"); ! no_file_store || STORE=()
for c in "$MAIN" "$ADMIN" ${STORE[@]+"${STORE[@]}"} "$VAULT" ${WRITERS[@]+"${WRITERS[@]}"}; do
  [[ "$(docker inspect -f '{{.State.Status}}' "$c" 2>/dev/null)" == running ]] || fail "$c is not running"
done
one_state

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
  docker run --rm --init --name "$HELPER" --network none --user 0:0 --volumes-from "$container:ro" --entrypoint "$1" "$(docker inspect -f '{{.Image}}' "$container")" "${@:2}"
}
db_kib() { docker exec "$1" psql -U "$2" -d postgres -At -c "SELECT COALESCE(sum(pg_database_size(oid)), 0)::bigint / 1024 FROM pg_database"; }
files_size() { [[ ${#STORE[@]} -gt 0 ]] || { echo 0; return; }; helper "$FILES" du -sk /data | cut -f1; }
# One assignment each: inside an arithmetic expression a failed query would count as nothing.
main_kib="$(db_kib "$MAIN" "${HAMSU_PG_MAIN_USER:-hamsu}")" && admin_kib="$(db_kib "$ADMIN" "${HAMSU_PG_ADMIN_USER:-hamsu_admin}")" \
  && files_kib="$(files_size)" && vault_kib="$(helper "$VAULT" du -sk /vault/data | cut -f1)" \
  && docker_dir="$(docker info -f '{{.DockerRootDir}}')" || fail "the size of the data could not be read"
# The dumps, their restored copy (in Docker's directory) and the set before and after encryption.
need=$(( (main_kib + admin_kib) * 4 + (files_kib + vault_kib) * 2 + RESERVE_KIB ))
for d in "$BASE" "$docker_dir"; do
  free="$(df -Pk "$d" | awk 'NR==2 { print $4 }')"
  [[ -n "$free" && "$free" -gt "$need" ]] || fail "not enough free disk space (need ${need} KiB, have ${free:-unknown} KiB)"
done

ID="$(date -u +%Y%m%dT%H%M%SZ)"
# The dumps have a passphrase of their own that travels inside the set.
python3 -c 'import secrets; print(secrets.token_urlsafe(48))' >"$SET/postgres.passphrase"
export HAMSU_BACKUP_PASSPHRASE_FILE="$SET/postgres.passphrase" HAMSU_BACKUP_DIR="$SET/postgres"
export HAMSU_BACKUP_CONFIRM=1 HAMSU_RESTORE_CONFIRM=1
# A database error can quote a value of a row: quoted text and the detail lines are left out.
explain() { grep -vE 'DETAIL|CONTEXT|COPY' "$1" | tail -n 3 | sed -E 's/"[^"]*"/"..."/g; s/\(.*\)=\(.*\)/(...)/g' >&2 || true; fail "$2"; }

started=$SECONDS
for c in ${WRITERS[@]+"${WRITERS[@]}"}; do pause "$c"; done
timeout "$PAUSE_LIMIT" bash "$HERE/network-hardening-backup.sh" >"$WORK/dump.log" 2>&1 9>&- \
  || explain "$WORK/dump.log" "the databases could not be dumped within ${PAUSE_LIMIT} s"
export -f helper
if [[ ${#STORE[@]} -gt 0 ]]; then
  # Files after the databases: every stored document row then has its file.
  pause "$FILES"
  left=$(( PAUSE_LIMIT - (SECONDS - started) )); [[ "$left" -gt 0 ]] || fail "the pause took too long"
  FILES="$FILES" timeout "$left" bash -c 'helper "$FILES" tar -C /data -cf - .' >"$SET/files.tar" 9>&- || fail "the uploaded files could not be copied in time"
fi
still_paused || fail "a service was continued or restarted during the copy"
continue_all || fail "the services could not be continued"
paused_seconds=$(( SECONDS - started ))

# Vault writes one file per entry. Paused, it is in the state of a sudden stop, and it stays unsealed.
pause "$VAULT"
VAULT="$VAULT" timeout "$PAUSE_LIMIT" bash -c 'helper "$VAULT" tar -C /vault/data -cf - .' >"$SET/vault.tar" 9>&- || fail "the Vault data could not be copied in time"
still_paused || fail "Vault was continued or restarted during the copy"
continue_all || fail "Vault could not be continued"

tar -C "$ROOT" -cf "$SET/settings.tar" "${SETTINGS[@]}"
# A release in between would leave old databases beside new settings.
one_state
[[ ${#STORE[@]} -gt 0 ]] || no_file_store || fail "a file store was started during the copy"

# The copy is proven before it is encrypted: afterwards this host cannot read it.
bash "$HERE/network-hardening-restore-verify.sh" >"$WORK/restore.log" 2>&1 9>&- || explain "$WORK/restore.log" "the dumps could not be restored in isolation"

image() { docker inspect -f '{{.Config.Image}}' "$1"; }
python3 - "$SET/set.json" "$ID" "$COMMIT" "$paused_seconds" "${STORE[0]:+$(image "$FILES")}" "$(image "$VAULT")" "${SETTINGS[@]}" <<'PY'
import json, sys
path, ident, commit, paused, files, vault, *settings = sys.argv[1:]
missing = [] if files else ["uploaded files: this host has no file store"]
with open(path, "w") as out:
    json.dump({"format": 1, "id": ident, "commit": commit, "paused_seconds": int(paused), "settings": settings,
               "images": {"files": files or None, "vault": vault},
               "not_included": ["Vault unseal keys", "files the Vault agents write", "broker messages", "Redis"] + missing}, out, indent=2)
PY
(cd "$SET" && list_files . | xargs -d '\n' sha256sum >SHA256SUMS)

OUT="$BASE/recovery-$ID.tar.gpg"
[[ ! -e "$OUT" ]] || fail "a set with this name exists"
tar -C "$SET" -cf - . | gpg --batch --quiet --homedir "$RING" --trust-model always --recipient "$FPR" --output "$WORK/out.gpg" --encrypt \
  || fail "the set could not be encrypted"
sync "$WORK/out.gpg"
mv "$WORK/out.gpg" "$OUT"
echo "recovery_set: CREATED file=$(basename "$OUT") sha256=$(sha256sum "$OUT" | cut -d' ' -f1) kib=$(du -k "$OUT" | cut -f1) key=$FPR paused_seconds=$paused_seconds files=$([[ ${#STORE[@]} -gt 0 ]] && echo copied || echo none) dumps=restored"
