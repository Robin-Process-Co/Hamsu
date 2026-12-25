#!/usr/bin/env bash
# Synthetic two-instance backup and restore drill. No live data and no host ports.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
IMAGE="postgres:16.16-alpine@sha256:a21b89cba8b1d2fde2c32d6bf5b50d540ab370ac05e93dfc63ad36a8893341ae"
# The drill restores into the same PostgreSQL 16.16 server; CI uses the official image (no registry login).
export HAMSU_RESTORE_PG_IMAGE="$IMAGE"
PY="$ROOT/infra/scripts/network-hardening-manifest.py"
BACKUP_SH="$ROOT/infra/scripts/network-hardening-backup.sh"
RESTORE_SH="$ROOT/infra/scripts/network-hardening-restore-verify.sh"
SUFFIX="$$"
MAIN="hamsu-drill-main-$SUFFIX"
ADMIN="hamsu-drill-admin-$SUFFIX"
MAIN_NET="hamsu-drill-net-main-$SUFFIX"
ADMIN_NET="hamsu-drill-net-admin-$SUFFIX"
WORK="$(mktemp -d)"
PASS="$WORK/pass"
SRC_PASS="$WORK/src-pass"
python3 - "$PASS" "$SRC_PASS" "$SUFFIX" <<'PY'
import secrets, sys
open(sys.argv[1], "w", encoding="utf-8").write(secrets.token_urlsafe(32) + "\n")
open(sys.argv[2], "w", encoding="utf-8").write(secrets.token_urlsafe(32) + "\n")
PY
chmod 600 "$PASS" "$SRC_PASS"
PASS_COUNT=0
FAIL_COUNT=0

pass() { PASS_COUNT=$((PASS_COUNT + 1)); printf 'PASS %s\n' "$1"; }
fail() { FAIL_COUNT=$((FAIL_COUNT + 1)); printf 'FAIL %s\n' "$1"; }

cleanup() {
  docker rm -f -v "$MAIN" "$ADMIN" >/dev/null 2>&1 || true
  docker network rm "$MAIN_NET" "$ADMIN_NET" >/dev/null 2>&1 || true
  docker ps -aq --filter name="hamsu-restore-" | xargs -r docker rm -f -v >/dev/null 2>&1 || true
  docker network ls --format '{{.Name}}' | grep "^hamsu-restore-net-" | xargs -r docker network rm >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

start_db() {
  local name="$1" user="$2" net="$3"
  docker network create --internal "$net" >/dev/null
  docker run -d --name "$name" --network "$net" \
    -e POSTGRES_PASSWORD_FILE=/run/src/pw \
    -e POSTGRES_USER="$user" \
    -e POSTGRES_DB=postgres \
    -v "$SRC_PASS:/run/src/pw:ro" \
    "$IMAGE" >/dev/null
  local streak=0
  local _
  for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31 32 33 34 35 36 37 38 39 40 41 42 43 44 45 46 47 48 49 50 51 52 53 54 55 56 57 58 59 60; do
    if docker exec "$name" psql -U "$user" -d postgres -At -c "SELECT 1" >/dev/null 2>&1; then
      streak=$((streak + 1))
      if [[ "$streak" -ge 3 ]]; then
        return 0
      fi
    else
      streak=0
    fi
    sleep 1
  done
  echo "database $name did not become ready" >&2
  return 1
}

sql() {
  docker exec -i "$1" psql -U "$2" -d postgres -v ON_ERROR_STOP=1 -q >/dev/null
}

start_db "$MAIN" hamsu "$MAIN_NET"
start_db "$ADMIN" hamsu_admin "$ADMIN_NET"
sql "$MAIN" hamsu <<'SQL'
CREATE ROLE app_owner LOGIN;
CREATE DATABASE appdb OWNER app_owner TEMPLATE template0;
CREATE TABLE public.main_marker (id integer);
INSERT INTO public.main_marker VALUES (1), (2);
SQL
sql "$ADMIN" hamsu_admin <<'SQL'
CREATE ROLE admin_owner LOGIN;
CREATE DATABASE admindb OWNER admin_owner TEMPLATE template0;
CREATE TABLE public.admin_marker (id integer);
INSERT INTO public.admin_marker VALUES (1), (2), (3);
SQL

export HAMSU_BACKUP_CONFIRM=1
export HAMSU_BACKUP_PASSPHRASE_FILE="$PASS"
export HAMSU_BACKUP_DIR="$WORK/backup"
export HAMSU_PG_MAIN_CONTAINER="$MAIN"
export HAMSU_PG_ADMIN_CONTAINER="$ADMIN"
export HAMSU_PG_MAIN_USER=hamsu
export HAMSU_PG_ADMIN_USER=hamsu_admin
bash "$BACKUP_SH"
test -f "$WORK/backup/main/postgres.dump.enc"
test -f "$WORK/backup/admin/postgres.dump.enc"
test -f "$WORK/backup/main/globals.sql.enc"
test -f "$WORK/backup/admin/globals.sql.enc"
python3 - "$WORK/backup/manifest.json" <<'PY'
import json, sys
data = json.load(open(sys.argv[1], encoding="utf-8"))
main = [item["database"] for item in data["artifacts"] if item["instance"] == "main" and item["kind"] == "database"]
admin = [item["database"] for item in data["artifacts"] if item["instance"] == "admin" and item["kind"] == "database"]
assert "postgres" in main and "postgres" in admin
assert "appdb" in main and "admindb" in admin
assert data["completed"] is True
paths = [item["filename"] for item in data["artifacts"] if item["database"] == "postgres"]
assert set(paths) == {"admin/postgres.dump.enc", "main/postgres.dump.enc"}
main_tables = [table["name"] for item in data["artifacts"] if item["instance"] == "main" for table in item.get("tables") or []]
admin_tables = [table["name"] for item in data["artifacts"] if item["instance"] == "admin" for table in item.get("tables") or []]
assert "main_marker" in main_tables and "admin_marker" not in main_tables
assert "admin_marker" in admin_tables and "main_marker" not in admin_tables
main_rows = [table["rows"] for item in data["artifacts"] if item["instance"] == "main" for table in item.get("tables") or [] if table["name"] == "main_marker"]
admin_rows = [table["rows"] for item in data["artifacts"] if item["instance"] == "admin" for table in item.get("tables") or [] if table["name"] == "admin_marker"]
assert main_rows == [2] and admin_rows == [3]
PY
pass "two instances both containing postgres stay in separate artifacts"

export HAMSU_RESTORE_CONFIRM=1
bash "$RESTORE_SH"
if docker ps -aq --filter name="hamsu-restore-" | grep -q .; then
  fail "cleanup after successful restore"
else
  pass "cleanup after successful restore"
fi

expect_fail() {
  local name="$1"
  shift
  set +e
  "$@" >/dev/null 2>&1
  local rc=$?
  set -e
  if [[ "$rc" -ne 0 ]]; then pass "$name"; else fail "$name"; fi
}

copy_backup() {
  local dest="$1"
  rm -rf "$dest"
  cp -a "$WORK/backup" "$dest"
}

copy_backup "$WORK/missing-db"
rm -f "$WORK/missing-db/main/appdb.dump.enc" "$WORK/missing-db/main/appdb.dump.enc.hmac"
expect_fail "missing database dump" env HAMSU_BACKUP_DIR="$WORK/missing-db" bash "$BACKUP_SH" verify "$WORK/missing-db"

copy_backup "$WORK/missing-globals"
rm -f "$WORK/missing-globals/admin/globals.sql.enc" "$WORK/missing-globals/admin/globals.sql.enc.hmac"
expect_fail "missing globals" env HAMSU_BACKUP_DIR="$WORK/missing-globals" bash "$BACKUP_SH" verify "$WORK/missing-globals"

copy_backup "$WORK/corrupt"
printf 'x' >> "$WORK/corrupt/main/postgres.dump.enc"
expect_fail "corrupted encrypted backup" env HAMSU_BACKUP_DIR="$WORK/corrupt" bash "$BACKUP_SH" verify "$WORK/corrupt"

printf 'wrong-passphrase\n' > "$WORK/wrong"
chmod 600 "$WORK/wrong"
expect_fail "incorrect passphrase" env HAMSU_BACKUP_PASSPHRASE_FILE="$WORK/wrong" HAMSU_BACKUP_DIR="$WORK/backup" bash "$BACKUP_SH" verify "$WORK/backup"

copy_backup "$WORK/incomplete"
python3 - "$WORK/incomplete/manifest.json" "$PY" "$PASS" <<'PY'
import json, os, subprocess, sys
path, tool, passphrase = sys.argv[1:]
data = json.load(open(path, encoding="utf-8"))
data["completed"] = False
json.dump(data, open(path, "w", encoding="utf-8"), indent=2, sort_keys=True)
subprocess.check_call([sys.executable, tool, "rehmac", os.path.dirname(path), passphrase])
PY
expect_fail "incomplete manifest" env HAMSU_BACKUP_DIR="$WORK/incomplete" bash "$BACKUP_SH" verify "$WORK/incomplete"

seal_globals() {
  local dest="$1" sql="$2"
  python3 - "$PY" "$dest" "$PASS" "$sql" <<'PY'
import importlib.machinery, json, os, sys
tool, dest, passphrase, sql = sys.argv[1:]
mod = importlib.machinery.SourceFileLoader("manifest", tool).load_module()
path = os.path.join(dest, "main", "globals.sql.enc")
digest = mod.encrypt_bytes(sql.encode(), path, passphrase)
manifest_path = os.path.join(dest, "manifest.json")
data = json.load(open(manifest_path, encoding="utf-8"))
for item in data["artifacts"]:
    if item["instance"] == "main" and item["kind"] == "globals":
        item["bytes"] = os.path.getsize(path)
        item["hmac_sha256"] = digest
json.dump(data, open(manifest_path, "w", encoding="utf-8"), indent=2, sort_keys=True)
mod.write_hmac(manifest_path, passphrase)
PY
}

copy_backup "$WORK/bad-sql"
seal_globals "$WORK/bad-sql" $'SELECT 1/0;\n'
expect_fail "unexpected SQL error" env HAMSU_BACKUP_DIR="$WORK/bad-sql" HAMSU_RESTORE_CONFIRM=1 bash "$RESTORE_SH"
if docker ps -aq --filter name="hamsu-restore-" | grep -q .; then
  fail "cleanup after SQL error"
else
  pass "cleanup after SQL error"
fi

copy_backup "$WORK/bad-role"
seal_globals "$WORK/bad-role" $'CREATE ROLE dup_role;\nCREATE ROLE dup_role;\n'
expect_fail "failed role creation" env HAMSU_BACKUP_DIR="$WORK/bad-role" HAMSU_RESTORE_CONFIRM=1 bash "$RESTORE_SH"
if docker ps -aq --filter name="hamsu-restore-" | grep -q .; then
  fail "cleanup after failed role creation"
else
  pass "cleanup after failed role creation"
fi

copy_backup "$WORK/extra"
printf 'x' > "$WORK/extra/unexpected.txt"
expect_fail "unexpected extra artifact" env HAMSU_BACKUP_DIR="$WORK/extra" bash "$BACKUP_SH" verify "$WORK/extra"

export HAMSU_BACKUP_DIR="$WORK/backup"
bash "$RESTORE_SH" &
restore_pid=$!
seen=0
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31 32 33 34 35 36 37 38 39 40 41 42 43 44 45 46 47 48 49 50 51 52 53 54 55 56 57 58 59 60; do
  if docker ps -aq --filter name="hamsu-restore-" | grep -q .; then
    seen=1
    break
  fi
  if ! kill -0 "$restore_pid" 2>/dev/null; then
    break
  fi
  sleep 1
done
if [[ "$seen" -eq 1 ]]; then
  pkill -TERM -P "$restore_pid" 2>/dev/null || true
  kill -TERM "$restore_pid" 2>/dev/null || true
fi
set +e
wait "$restore_pid"
set -e
if docker ps -aq --filter name="hamsu-restore-" | grep -q .; then
  fail "cleanup after interrupted restoration"
else
  pass "cleanup after interrupted restoration"
fi

# The step deploy-vps runs before a release: creates its own passphrase, backs up, verifies, restores.
predeploy() {
  env -u HAMSU_BACKUP_PASSPHRASE_FILE -u HAMSU_BACKUP_DIR -u HAMSU_BACKUP_CONFIRM -u HAMSU_RESTORE_CONFIRM \
    HAMSU_ROOT="$WORK/root" "$@" bash "$ROOT/infra/scripts/predeploy-backup.sh"
}
mkdir -p "$WORK/root"
out="$(predeploy 2>&1)" || true
key="$WORK/root/infra/secrets/backup_passphrase"
if grep -q '^predeploy_backup: PASS .*restore=verified' <<<"$out" && [[ "$(stat -c %a "$key")" == 600 ]] && ! grep -qF "$(cat "$key")" <<<"$out"; then
  pass "pre-deployment backup restores and does not show its passphrase"
else
  fail "pre-deployment backup"; grep -vF "$(cat "$key" 2>/dev/null || echo none)" <<<"$out" | tail -5
fi
expect_fail "pre-deployment backup without a database server" predeploy HAMSU_PG_ADMIN_CONTAINER=hamsu-drill-absent

printf 'results pass=%s fail=%s\n' "$PASS_COUNT" "$FAIL_COUNT"
[[ "$FAIL_COUNT" -eq 0 ]]
