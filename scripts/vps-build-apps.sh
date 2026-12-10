#!/usr/bin/env bash
set -euo pipefail
cd /opt/hamsu
exec docker compose -f docker-compose.dev.yml build \
  identity-service opportunity-service competition-service \
  contract-service notification-service audit-service config-service
