#!/usr/bin/env bash
# Bring up main PWA + Admin Panel + Kong + edge proxy on the Linux VPS.
set -euo pipefail
cd /opt/hamsu

if [[ ! -f .env ]]; then
  cp .env.example .env
fi

bash infra/scripts/seed-dev-secrets.sh
chmod +x scripts/*.sh infra/scripts/*.sh infra/tls/*.sh || true

# Frontend stack (Admin DB required for admin-panel; Kong for main API edge)
# The Vault overlay delivers the files admin-panel cannot work without.
docker compose -f docker-compose.dev.yml -f docker-compose.vault.yml up -d --build postgres-admin frontend admin-panel kong edge-proxy

echo "=== compose ps ==="
docker compose -f docker-compose.dev.yml -f docker-compose.vault.yml ps frontend admin-panel kong edge-proxy postgres-admin

echo "=== local health ==="
curl -fsS --resolve app-hamsu.com:443:127.0.0.1 https://app-hamsu.com/health || true
echo
curl -fsS http://127.0.0.1:3100/health || true
echo
