#!/usr/bin/env bash
# Linux VPS bootstrap per operations-runbooks.md §1 and implementation-readiness §2.3
# Run ONLY on the remote Linux VPS (SSH). Do not execute as Windows local infra bring-up.
# Prefer: commit/push → GitHub Actions deploy → or ssh user@vps and run from the deployed checkout.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "==> Seeding local secret files (dev placeholders if missing)"
bash infra/scripts/seed-dev-secrets.sh

if [[ ! -f .env ]]; then
  cp .env.example .env
  echo "Created .env from .env.example — edit before production use"
fi

echo "==> Generating internal TLS material (dev)"
bash infra/tls/generate-dev-certs.sh || echo "WARN: openssl cert generation skipped/failed"

echo "==> Bringing up infrastructure dependencies first"
python3 infra/scripts/postgres-upgrade-gate.py --env-file .env --authorized false -- docker compose -f docker-compose.dev.yml
docker compose -f docker-compose.dev.yml up -d postgres postgres-admin redis rabbitmq minio

echo "==> Waiting for postgres"
for i in $(seq 1 60); do
  if docker compose -f docker-compose.dev.yml exec -T postgres pg_isready -U hamsu >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

echo "==> Bringing up Keycloak + application services + Kong + frontends"
docker compose -f docker-compose.dev.yml up -d --build

echo "==> Stack status"
docker compose -f docker-compose.dev.yml ps
echo "Main PWA:   http://localhost:3000"
echo "Admin Panel http://localhost:3100 (separate IdP — D-055; reject main tokens)"
echo "Kong proxy: http://localhost:8000"
echo "Keycloak:   http://localhost:8080 (main realm hamsu-main only)"
