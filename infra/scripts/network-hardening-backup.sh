#!/usr/bin/env bash
# Discover both PostgreSQL instances, encrypt each dump, and write an integrity manifest.
# Refuses to run without an explicit confirm flag. Does not stop services or delete volumes.
# Does not print the passphrase, password hashes, or table rows.
set -euo pipefail

if [[ "${1:-}" == "verify" ]]; then
  DIR="${2:-${HAMSU_BACKUP_DIR:-}}"
  PASS="${HAMSU_BACKUP_PASSPHRASE_FILE:-}"
  [[ -n "$DIR" && -n "$PASS" ]] || { echo "Usage: HAMSU_BACKUP_PASSPHRASE_FILE=... $0 verify <backup-dir>" >&2; exit 2; }
  python3 "$(dirname "$0")/network-hardening-manifest.py" check-perms "$PASS"
  python3 "$(dirname "$0")/network-hardening-manifest.py" verify "$DIR" "$PASS"
  exit 0
fi

if [[ "${HAMSU_BACKUP_CONFIRM:-}" != "1" ]]; then
  echo "Refusing to run. Set HAMSU_BACKUP_CONFIRM=1 after the maintenance window is approved." >&2
  exit 2
fi
PASS="${HAMSU_BACKUP_PASSPHRASE_FILE:-}"
python3 "$(dirname "$0")/network-hardening-manifest.py" check-perms "$PASS"

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="${HAMSU_BACKUP_DIR:-$ROOT/var/backups/network-hardening-$STAMP}"
MAIN_CONTAINER="${HAMSU_PG_MAIN_CONTAINER:-hamsu-dev-postgres-1}"
ADMIN_CONTAINER="${HAMSU_PG_ADMIN_CONTAINER:-hamsu-dev-postgres-admin-1}"
MAIN_USER="${HAMSU_PG_MAIN_USER:-hamsu}"
ADMIN_USER="${HAMSU_PG_ADMIN_USER:-hamsu_admin}"

mkdir -p "$OUT"
chmod 700 "$OUT"
START="$(date +%s)"
python3 "$(dirname "$0")/network-hardening-manifest.py" backup "$OUT" "$PASS" \
  "$MAIN_CONTAINER" "$MAIN_USER" "$ADMIN_CONTAINER" "$ADMIN_USER"
echo "backup_seconds=$(( $(date +%s) - START ))"
echo "backup_dir=${OUT}"
