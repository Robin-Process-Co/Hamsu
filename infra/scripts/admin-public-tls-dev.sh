#!/usr/bin/env bash
# Development HTTPS for the Admin name in infra/nginx/admin-public.env
# (Admin domain decision; D-054/D-055 plane separation).
# Uses the shared, tested TLS implementation with the Admin profile:
# authoritative DNS and CAA checks, the shared certbot lock, --cert-name issuance with
# the hardened certbot image, nginx -t before every reload, and rollback on failure.
# It never recreates edge-proxy or admin-panel and never touches the Main certificate.
#   check | prepare | issue | ensure | refresh
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export TLS_PROFILE=admin
exec bash "$SCRIPT_DIR/main-public-tls-dev.sh" "$@"
