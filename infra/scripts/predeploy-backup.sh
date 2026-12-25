#!/usr/bin/env bash
# Encrypted backup of both PostgreSQL servers and a restore drill, before a release changes anything.
# Authorized Linux host only; deploy-vps runs it between the file sync and the first container change.
# Any failure stops the deployment. Live volumes are only read; the drill uses throw-away containers.
#
# The passphrase is created once on the host, mode 0600, and never printed. It protects copies that
# leave the host, not against an administrator of this host: keep a copy of it in another place.
# Old backups are not deleted here. HAMSU_* names of the scripts below are overridable for tests.
set -euo pipefail

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
HERE="$(cd "$(dirname "$0")" && pwd)"
PASS="${HAMSU_BACKUP_PASSPHRASE_FILE:-$ROOT/infra/secrets/backup_passphrase}"
BASE="${HAMSU_BACKUP_BASE:-$ROOT/var/backups}"
MAIN="${HAMSU_PG_MAIN_CONTAINER:-hamsu-dev-postgres-1}"
ADMIN="${HAMSU_PG_ADMIN_CONTAINER:-hamsu-dev-postgres-admin-1}"
fail() { echo "predeploy_backup: FAIL — $*" >&2; exit 1; }

umask 077
if [[ ! -e "$PASS" ]]; then
  mkdir -p "$(dirname "$PASS")"
  python3 -c 'import secrets; print(secrets.token_urlsafe(48))' >"$PASS"
  echo "predeploy_backup: passphrase=created"
fi
mkdir -p "$BASE"

# Dumps, restored copies and temporary files stay well below four times the live size.
size() { docker exec "$1" psql -U "$2" -d postgres -At -c "SELECT COALESCE(sum(pg_database_size(oid)), 0)::bigint FROM pg_database"; }
need=$(( ($(size "$MAIN" "${HAMSU_PG_MAIN_USER:-hamsu}") + $(size "$ADMIN" "${HAMSU_PG_ADMIN_USER:-hamsu_admin}")) * 4 / 1024 ))
free=$(df -Pk "$BASE" | awk 'NR==2 { print $4 }')
[[ "$free" -gt "$need" ]] || fail "not enough free disk space (need ${need} KiB, have ${free} KiB)"

export HAMSU_BACKUP_PASSPHRASE_FILE="$PASS" HAMSU_BACKUP_CONFIRM=1 HAMSU_RESTORE_CONFIRM=1
export HAMSU_BACKUP_DIR="$BASE/predeploy-$(date -u +%Y%m%dT%H%M%SZ)"
bash "$HERE/network-hardening-backup.sh"
bash "$HERE/network-hardening-backup.sh" verify "$HAMSU_BACKUP_DIR"
bash "$HERE/network-hardening-restore-verify.sh"
echo "predeploy_backup: PASS dir=$(basename "$HAMSU_BACKUP_DIR") size_kib=$(du -sk "$HAMSU_BACKUP_DIR" | cut -f1) free_kib=${free} restore=verified"
