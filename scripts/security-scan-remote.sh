#!/usr/bin/env bash
# Optional host-side helper for the authorized Linux VPS (D-132).
# Prefer GitHub Actions dependency-security.yml for gated promotion.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "${ROOT}"

echo "security-scan-remote: compose config"
docker compose -f docker-compose.dev.yml config >/dev/null

echo "security-scan-remote: nginx pin present"
grep -q 'nginx:1.30.9-alpine@sha256:' docker-compose.dev.yml

if command -v trivy >/dev/null 2>&1; then
  echo "security-scan-remote: trivy image nginx (fixable only, exit 1 on hits)"
  trivy image --ignore-unfixed --exit-code 1 \
    nginx:1.30.9-alpine@sha256:f4d899d80aace5e118306956588eb256be0a1bcac97058d98e4788cd1c9082d5
else
  echo "security-scan-remote: trivy not installed on host — use GitHub Actions dependency-security workflow"
fi

echo "security-scan-remote: complete"
