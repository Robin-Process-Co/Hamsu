#!/usr/bin/env bash
# Runtime checks for the hardened PostgreSQL image (used before publishing and on every scan).
# Fresh initialization through the official entrypoint, privilege drop to postgres (uid 70),
# no gosu, init scripts applied, and the expected server version. Synthetic data only.
set -euo pipefail
IMAGE="${1:?usage: verify-image.sh <image-ref>}"
NAME="hamsu-pg-verify-$$"
PW="$(mktemp)"; INIT="$(mktemp)"
trap 'docker rm -f -v "$NAME" >/dev/null 2>&1 || true; rm -f "$PW" "$INIT"' EXIT
python3 -c "import secrets,sys; open(sys.argv[1],'w').write(secrets.token_urlsafe(24))" "$PW"
printf 'CREATE DATABASE verify_init;\n' > "$INIT"
chmod 644 "$PW" "$INIT"

test "$(docker run --rm --entrypoint sh "$IMAGE" -c 'command -v gosu || echo none')" = none
test "$(docker run --rm --entrypoint sh "$IMAGE" -c 'grep -c "exec su-exec postgres " /usr/local/bin/docker-entrypoint.sh')" = 1
test "$(docker run --rm --entrypoint id "$IMAGE" -u postgres)" = 70
docker run --rm --entrypoint postgres "$IMAGE" -V | grep -qx 'postgres (PostgreSQL) 16.16'

docker run -d --name "$NAME" -e POSTGRES_USER=verify -e POSTGRES_DB=verify \
  -e POSTGRES_PASSWORD_FILE=/run/pw -v "$PW:/run/pw:ro" \
  -v "$INIT:/docker-entrypoint-initdb.d/01-init.sql:ro" "$IMAGE" >/dev/null
for _ in $(seq 1 60); do
  docker exec "$NAME" pg_isready -q -U verify -d verify 2>/dev/null && break
  sleep 2
done
sleep 3
docker exec "$NAME" pg_isready -q -U verify -d verify
test "$(docker exec "$NAME" psql -U verify -d verify -Atc "select count(*) from pg_database where datname='verify_init'")" = 1
# Every server process runs as postgres; none as root.
users="$(docker exec "$NAME" ps -o user= -o comm= | awk '$2 ~ /^postgres/ {print $1}' | sort -u | tr '\n' ' ')"
test "$users" = "postgres "
test "$(docker exec "$NAME" stat -c %U:%a /var/lib/postgresql/data)" = "postgres:700"
echo "postgres_image_verify=PASS ($IMAGE)"
