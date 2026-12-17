#!/usr/bin/env bash
# Restore Main and Admin into separate disposable PostgreSQL containers.
# No host ports. Internal networks only. Live volumes are not mounted or removed.
set -euo pipefail

if [[ "${HAMSU_RESTORE_CONFIRM:-}" != "1" ]]; then
  echo "Refusing to run. Set HAMSU_RESTORE_CONFIRM=1 to verify a backup in isolation." >&2
  exit 2
fi
DIR="${HAMSU_BACKUP_DIR:-}"
PASS="${HAMSU_BACKUP_PASSPHRASE_FILE:-}"
[[ -n "$DIR" && -d "$DIR" ]] || { echo "Set HAMSU_BACKUP_DIR to an existing backup directory." >&2; exit 2; }
python3 "$(dirname "$0")/network-hardening-manifest.py" check-perms "$PASS"

STATE="$(mktemp)"
PW="$(mktemp)"
chmod 600 "$PW" "$STATE"
python3 - "$PW" <<'PY'
import secrets, sys
open(sys.argv[1], "w", encoding="utf-8").write(secrets.token_urlsafe(32))
PY
chmod 600 "$PW"

cleanup() {
  if [[ -f "$STATE" ]]; then
    local lines=()
    mapfile -t lines < "$STATE"
    local line kind name
    for line in "${lines[@]}"; do
      kind="${line%% *}"
      name="${line#* }"
      [[ "$kind" == "container" && -n "$name" ]] || continue
      docker rm -f -v "$name" >/dev/null 2>&1 || true
    done
    for line in "${lines[@]}"; do
      kind="${line%% *}"
      name="${line#* }"
      [[ "$kind" == "network" && -n "$name" ]] || continue
      docker network rm "$name" >/dev/null 2>&1 || true
    done
  fi
  rm -f "$PW" "$STATE"
}
on_signal() {
  cleanup
  exit 143
}
trap on_signal INT TERM
trap cleanup EXIT

START="$(date +%s)"
python3 "$(dirname "$0")/network-hardening-manifest.py" restore "$DIR" "$PASS" "$STATE" "$PW"
echo "restore_seconds=$(( $(date +%s) - START ))"
echo "restore_cleanup=complete"
