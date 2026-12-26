#!/usr/bin/env bash
# First start on a Linux host without data (operations-runbooks.md 1.1b). Never on Windows.
# It prepares the servers that the first release checks and backs up; the release starts the rest.
# Overridable for tests: COMPOSE, PROJECT.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
export HAMSU_ROOT="$ROOT"
export COMPOSE="${COMPOSE:-docker compose -f $ROOT/docker-compose.dev.yml -f $ROOT/docker-compose.vault.yml}"

# Asked before anything is written, so that a host in use keeps every file. runtime-secrets.py asks again.
PROJECT="${PROJECT:-$(sed -n 's/^name: //p' docker-compose.dev.yml)}"
[[ -n "$PROJECT" ]] || { echo "FAIL: the project has no name" >&2; exit 1; }
found=$(docker ps -aq --filter "label=com.docker.compose.project=$PROJECT")
volumes=$(docker volume ls --format '{{.Name}}')
if [[ -n "$found" ]] || grep -q "^${PROJECT}_" <<<"$volumes"; then
  echo "FAIL: this host has data of the project; nothing was changed" >&2
  exit 1
fi

[[ -f .env ]] || cp .env.example .env
chmod 600 .env
bash infra/scripts/seed-dev-secrets.sh
mkdir -p var/backups var/nginx/hamsu

echo "==> Images of the database servers"
python3 infra/scripts/postgres-upgrade-gate.py --env-file .env --authorized false -- $COMPOSE

echo "==> Random secrets, before any server starts"
python3 infra/scripts/runtime-secrets.py --new-host

echo "==> Private images (needs docker login ghcr.io)"
images=$($COMPOSE config --format json | python3 -c '
import json, sys
services = json.load(sys.stdin)["services"]
print("\n".join(sorted({services[s]["image"] for s in ("postgres", "postgres-admin", "keycloak", "keycloak-admin")})))')
for image in $images; do docker pull -q "$image"; done

echo "==> Databases, Redis and the broker"
$COMPOSE up -d --no-deps --wait --wait-timeout 180 postgres postgres-admin redis rabbitmq
bash infra/scripts/broker-provision.sh </dev/null

echo "==> Identity servers"
$COMPOSE up -d --no-deps keycloak keycloak-admin
python3 infra/scripts/runtime-secrets.py --clients

echo "bootstrap: PASS - the host is ready for its first release (operations-runbooks.md 1.1b)"
