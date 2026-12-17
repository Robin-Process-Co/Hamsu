#!/usr/bin/env bash
# Encrypted PostgreSQL backup for the network-hardening window.
# Prepared only. Do not run until the owner opens that window.
# Does not stop services, delete volumes, or print dump contents or the passphrase.
set -euo pipefail

if [[ "${HAMSU_BACKUP_CONFIRM:-}" != "1" ]]; then
  echo "Refusing to run. Set HAMSU_BACKUP_CONFIRM=1 after the maintenance window is approved."
  exit 2
fi
if [[ ! -f "${HAMSU_BACKUP_PASSPHRASE_FILE:-}" ]]; then
  echo "Set HAMSU_BACKUP_PASSPHRASE_FILE to an existing file. The passphrase is not printed."
  exit 2
fi

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="${HAMSU_BACKUP_DIR:-$ROOT/var/backups/network-hardening-$STAMP}"
mkdir -p "$OUT"
chmod 700 "$OUT"

MAIN_CONTAINER="${HAMSU_PG_MAIN_CONTAINER:-hamsu-dev-postgres-1}"
ADMIN_CONTAINER="${HAMSU_PG_ADMIN_CONTAINER:-hamsu-dev-postgres-admin-1}"
MAIN_DBS=(audit competition config contract identity identity_d133_test keycloak notification opportunity postgres)
ADMIN_DBS=(admin keycloak_admin postgres)

encrypt_stream() {
  local dest="$1"
  openssl enc -aes-256-cbc -pbkdf2 -salt -pass "file:${HAMSU_BACKUP_PASSPHRASE_FILE}" -out "$dest"
  chmod 600 "$dest"
  echo "wrote ${dest} bytes=$(wc -c < "$dest" | tr -d ' ')"
}

dump_instance() {
  local container="$1" user="$2" prefix="$3"
  shift 3
  docker exec "$container" pg_dumpall -U "$user" --globals-only | encrypt_stream "$OUT/${prefix}-globals.sql.enc"
  local db
  for db in "$@"; do
    docker exec "$container" pg_dump -U "$user" -d "$db" -Fc | encrypt_stream "$OUT/${prefix}-${db}.dump.enc"
  done
}

dump_instance "$MAIN_CONTAINER" hamsu main "${MAIN_DBS[@]}"
dump_instance "$ADMIN_CONTAINER" hamsu_admin admin "${ADMIN_DBS[@]}"
echo "backup_complete dir=${OUT}"
echo "Next: run network-hardening-restore-verify.sh against this directory on an isolated container."
