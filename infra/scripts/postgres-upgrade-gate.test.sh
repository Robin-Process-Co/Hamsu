#!/usr/bin/env bash
# Regression scenarios for postgres-upgrade-gate.py on real containers and named volumes, in a
# throwaway Compose project (its own volumes only; removed at the end). Official public images
# stand in for "running" (16.11) and "target" (16.16), so no registry login is needed.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
GATE="$ROOT/infra/scripts/postgres-upgrade-gate.py"
OLD="postgres:16.11-alpine@sha256:4327b9fd295502f326f44153a1045a7170ddbfffed1c3829798328556cfd09e2"
NEW="postgres:16.16-alpine@sha256:a21b89cba8b1d2fde2c32d6bf5b50d540ab370ac05e93dfc63ad36a8893341ae"
P="pggate$$"
W="$(mktemp -d)"
PASS=0; FAIL=0
ok() { PASS=$((PASS + 1)); echo "PASS $1"; }
bad() { FAIL=$((FAIL + 1)); echo "FAIL $1"; }
check() { if eval "$2"; then ok "$1"; else bad "$1"; fi; }
cleanup() { (cd "$W" && docker compose down -v --remove-orphans >/dev/null 2>&1); docker volume rm -f "${P}_main-data" "${P}_admin-data" >/dev/null 2>&1; rm -rf "$W"; }
trap cleanup EXIT

docker pull -q "$OLD" >/dev/null && docker pull -q "$NEW" >/dev/null
cat > "$W/docker-compose.yml" <<Y
name: $P
x-hamsu-postgres-image: $NEW
services:
  postgres:
    image: \${HAMSU_POSTGRES_MAIN_IMAGE:?run the gate}
    pull_policy: never
    environment: {POSTGRES_PASSWORD: gate-test}
    volumes: [main-data:/var/lib/postgresql/data]
  postgres-admin:
    image: \${HAMSU_POSTGRES_ADMIN_IMAGE:?run the gate}
    pull_policy: never
    environment: {POSTGRES_PASSWORD: gate-test}
    volumes: [admin-data:/var/lib/postgresql/data]
volumes: {main-data: {}, admin-data: {}}
Y
cd "$W"
C="docker compose"
gate() { python3 "$GATE" --env-file "$W/.env" --authorized "$1" -- $C > "$W/out" 2>&1; }
var() { sed -n "s/^$1=//p" "$W/.env"; }
cid() { docker ps -a -q --filter "label=com.docker.compose.project=$P" --filter "label=com.docker.compose.service=$1"; }
img() { docker inspect -f '{{.Config.Image}}' "$(cid "$1")"; }
# Over TCP: the server that the image runs while it creates the data listens on the socket only.
ready() { for _ in $(seq 1 60); do $C exec -T "$1" pg_isready -q -h 127.0.0.1 -U postgres 2>/dev/null && return 0; sleep 1; done; return 1; }
setvars() { printf 'UNRELATED=keep\nHAMSU_POSTGRES_MAIN_IMAGE=%s\nHAMSU_POSTGRES_ADMIN_IMAGE=%s\n' "$1" "$2" > "$W/.env"; }

# 1. Genuine fresh installation: no containers, no volumes.
printf 'UNRELATED=keep\n' > .env
gate false; check "fresh install uses the target" '[[ $? == 0 && "$(var HAMSU_POSTGRES_MAIN_IMAGE)" == "$NEW" && "$(var HAMSU_POSTGRES_ADMIN_IMAGE)" == "$NEW" ]]'
check "unrelated .env lines kept" 'grep -qx UNRELATED=keep .env'

# 2. Existing running containers with data on the old image.
setvars "$OLD" "$OLD"; $C up -d >/dev/null 2>&1; ready postgres; ready postgres-admin
$C exec -T postgres psql -U postgres -qc "CREATE TABLE gate_marker(v int); INSERT INTO gate_marker VALUES (42)" >/dev/null
ids="$(cid postgres)$(cid postgres-admin)"
printf 'UNRELATED=keep\n' > .env
gate false; check "running containers are held on their image" '[[ $? == 0 && "$(var HAMSU_POSTGRES_MAIN_IMAGE)" == "$OLD" && "$(var HAMSU_POSTGRES_ADMIN_IMAGE)" == "$OLD" ]]'

# 3. Target image already downloaded; ordinary Compose execution afterwards.
$C up -d >/dev/null 2>&1
check "ordinary up keeps servers although the target image is present" '[[ "$(cid postgres)$(cid postgres-admin)" == "$ids" && "$(img postgres)" == "$OLD" ]]'

# 4. Ordinary Compose without the recorded variables (e.g. an older .env restored).
printf 'UNRELATED=keep\n' > .env
$C up -d >/dev/null 2>&1; rc=$?
check "Compose refuses to run without recorded images" '[[ $rc != 0 && "$(cid postgres)$(cid postgres-admin)" == "$ids" ]]'

# 5. Stopped container.
setvars "$NEW" "$NEW"; $C stop postgres >/dev/null 2>&1
gate false; check "stopped container is held (container beats a stale record)" '[[ $? == 0 && "$(var HAMSU_POSTGRES_MAIN_IMAGE)" == "$OLD" ]]'
grep -q recorded_image_differed "$W/out" && ok "stale record reported" || bad "stale record reported"

# 6. Removed container, retained volume, image recorded earlier.
setvars "$OLD" "$OLD"; $C rm -sf postgres >/dev/null 2>&1
gate false; check "removed container with data keeps the recorded image" '[[ $? == 0 && "$(var HAMSU_POSTGRES_MAIN_IMAGE)" == "$OLD" ]]'

# 7. Removed container, retained volume, nothing recorded: uncertain -> fail closed, .env untouched.
printf 'UNRELATED=keep\n' > .env; before="$(sha256sum .env)"
gate false; rc=$?
check "uncertain data state fails closed" '[[ $rc != 0 && "$(sha256sum .env)" == "$before" ]]'

# 8. Partial deployment failure: authorized run recorded the target, then failed before `up`.
setvars "$OLD" "$OLD"; $C up -d postgres >/dev/null 2>&1; ready postgres
gate true; check "authorized run records the target" '[[ $? == 0 && "$(var HAMSU_POSTGRES_MAIN_IMAGE)" == "$NEW" ]]'
gate false; check "next ordinary run returns to the running images" '[[ $? == 0 && "$(var HAMSU_POSTGRES_MAIN_IMAGE)" == "$OLD" && "$(var HAMSU_POSTGRES_ADMIN_IMAGE)" == "$OLD" ]]'

# 9. Mixed Main/Admin versions (Admin upgraded, Main not).
setvars "$OLD" "$NEW"; $C up -d postgres-admin >/dev/null 2>&1; ready postgres-admin
gate false; check "mixed versions are kept and reported" '[[ $? == 0 && "$(var HAMSU_POSTGRES_MAIN_IMAGE)" == "$OLD" && "$(var HAMSU_POSTGRES_ADMIN_IMAGE)" == "$NEW" ]] && grep -q mixed=yes "$W/out"'

# 10. Authorized upgrade of existing data.
gate true && $C up -d >/dev/null 2>&1; ready postgres
check "authorized upgrade moves data to the target intact" '[[ "$(img postgres)" == "$NEW" && "$($C exec -T postgres psql -U postgres -Atc "select v from gate_marker")" == 42 ]]'

# 11. Foreign or unreadable data: never upgraded, never treated as fresh.
$C down -v >/dev/null 2>&1
docker volume create "${P}_main-data" >/dev/null; docker volume create "${P}_admin-data" >/dev/null
docker run --rm --entrypoint sh -v "${P}_main-data:/d" "$OLD" -c 'echo 15 > /d/PG_VERSION'
docker run --rm --entrypoint sh -v "${P}_admin-data:/d" "$OLD" -c 'echo x > /d/unrelated'
printf 'UNRELATED=keep\nHAMSU_POSTGRES_MAIN_IMAGE=%s\n' "$OLD" > .env
gate true; rc=$?; check "another major version blocks an authorized upgrade" '[[ $rc != 0 ]]'
gate false; rc=$?; check "other-major data with a recorded image is not started" '[[ $rc != 0 ]] && grep -q "postgres: container=none volume=pg15" "$W/out"'
docker volume rm -f "${P}_main-data" >/dev/null
gate false; rc=$?; check "non-PostgreSQL content is not treated as fresh" '[[ $rc != 0 ]] && grep -q "postgres-admin: container=none volume=unknown" "$W/out"'

echo "results pass=$PASS fail=$FAIL"
[[ $FAIL == 0 ]]
