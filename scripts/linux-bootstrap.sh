#!/usr/bin/env bash
# First start on a Linux host without data (operations-runbooks.md 1.1b). Never on Windows.
# It prepares the servers that the first release checks and backs up; the release starts the rest.
# Overridable for tests: COMPOSE, PROJECT.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
export HAMSU_ROOT="$ROOT"
# The files of the environment in var/deploy-target (1.1a). An unknown word stops here.
COMPOSE="${COMPOSE:-$(bash infra/scripts/compose-files.sh)}"
export COMPOSE
# The files of stage and production need every secret, so the steps that make the secrets run without them.
BASE="${COMPOSE%% -f "$ROOT"/docker-compose.stage.yml*}"
# Those files also need a revision. No server started here carries it; the release writes the real one.
export HAMSU_DEPLOYED_REVISION=first-start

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
python3 infra/scripts/postgres-upgrade-gate.py --env-file .env --authorized false -- $BASE

echo "==> Random secrets, before any server starts"
COMPOSE="$BASE" python3 infra/scripts/runtime-secrets.py --new-host

if [[ "$COMPOSE" != "$BASE" ]]; then
  echo "==> Settings of a stage or production host"
  # The approved names of this environment. No certificate yet: the release gets those.
  bash infra/scripts/main-public-tls-dev.sh settings
  bash infra/scripts/admin-public-tls-dev.sh settings
  target=stage
  [[ "$COMPOSE" != *docker-compose.prod.yml* ]] || target=prod
  # Held in a variable and never printed: it contains the secrets.
  if ! rendered=$($COMPOSE --profile '*' config --format json) ||
    ! python3 infra/security/check-release-compose.py "$target" <<<"$rendered"; then
    echo "FAIL: no server was started; complete .env and run this again" >&2
    exit 1
  fi
fi

echo "==> Private images (needs docker login ghcr.io)"
images=$($COMPOSE config --format json | python3 -c '
import json, sys
services = json.load(sys.stdin)["services"]
print("\n".join(sorted({services[s]["image"] for s in ("postgres", "postgres-admin", "keycloak", "keycloak-admin", "kong")})))')
for image in $images; do docker pull -q "$image"; done

echo "==> Databases, Redis and the broker"
$COMPOSE up -d --no-deps --wait --wait-timeout 180 postgres postgres-admin redis rabbitmq
bash infra/scripts/broker-provision.sh </dev/null

echo "==> Identity servers"
$COMPOSE up -d --no-deps keycloak keycloak-admin
python3 infra/scripts/runtime-secrets.py --clients

# In development the release creates it with the first password of D-130; for production no way is decided.
if [[ "${target:-}" == stage ]]; then
  echo "==> First Super Admin"
  bash infra/scripts/admin-first-super-admin.sh </dev/null
fi

echo "bootstrap: PASS - the host is ready for its first release (operations-runbooks.md 1.1b)"
