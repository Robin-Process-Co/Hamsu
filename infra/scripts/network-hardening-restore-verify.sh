#!/usr/bin/env bash
# Restore an encrypted network-hardening backup into a throwaway PostgreSQL container.
# The container has no host port publish and is removed at the end.
# Refuses to touch the live hamsu-dev database containers or their volumes.
set -euo pipefail

if [[ "${HAMSU_RESTORE_CONFIRM:-}" != "1" ]]; then
  echo "Refusing to run. Set HAMSU_RESTORE_CONFIRM=1 to verify a backup in isolation."
  exit 2
fi
if [[ ! -d "${HAMSU_BACKUP_DIR:-}" || ! -f "${HAMSU_BACKUP_PASSPHRASE_FILE:-}" ]]; then
  echo "Set HAMSU_BACKUP_DIR and HAMSU_BACKUP_PASSPHRASE_FILE."
  exit 2
fi

NAME="hamsu-restore-verify-$$"
if [[ "$NAME" == *hamsu-dev* ]]; then
  echo "Refusing a container name that can match the live stack."
  exit 2
fi
NET="hamsu-restore-net-$$"
IMAGE="postgres:16.11-alpine@sha256:4327b9fd295502f326f44153a1045a7170ddbfffed1c3829798328556cfd09e2"

cleanup() {
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker network create "$NET" >/dev/null
docker run -d --name "$NAME" --network "$NET" \
  -e POSTGRES_PASSWORD=restore-verify-only \
  -e POSTGRES_USER=restore \
  "$IMAGE" >/dev/null

for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
  if docker exec "$NAME" pg_isready -U restore >/dev/null 2>&1; then
    break
  fi
  sleep 1
done
docker exec "$NAME" pg_isready -U restore >/dev/null

decrypt() {
  openssl enc -d -aes-256-cbc -pbkdf2 -pass "file:${HAMSU_BACKUP_PASSPHRASE_FILE}" -in "$1"
}

echo "restore_verify: globals and databases are restored only inside ${NAME}"
for globals in "$HAMSU_BACKUP_DIR"/*-globals.sql.enc; do
  decrypt "$globals" | docker exec -i "$NAME" psql -U restore -d postgres >/dev/null
done
for dump in "$HAMSU_BACKUP_DIR"/*.dump.enc; do
  base="$(basename "$dump" .dump.enc)"
  db="${base#*-}"
  docker exec "$NAME" psql -U restore -d postgres -c "CREATE DATABASE \"${db}\" WITH TEMPLATE template0;" >/dev/null || true
  decrypt "$dump" | docker exec -i "$NAME" pg_restore -U restore -d "$db" --no-owner --exit-on-error >/dev/null
done
docker exec "$NAME" psql -U restore -d postgres -Atc "SELECT datname FROM pg_database WHERE datistemplate = false ORDER BY 1;"
echo "restore_verify: names listed above came from the isolated container. Live volumes were not mounted."
