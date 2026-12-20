#!/usr/bin/env bash
# Issue / renew development Admin HTTPS (Let's Encrypt) and wire edge-proxy.
# Default hostname embeds the public VPS IPv4 via sslip.io (no custom DNS zone required).
# Retains localhost:3100 tunnel path. Does not print private keys.
set -euo pipefail

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
cd "$ROOT"
COMPOSE=(docker compose -f docker-compose.dev.yml -f docker-compose.vault.yml)

mkdir -p "$ROOT/var/nginx/hamsu" "$ROOT/var/certbot/www" "$ROOT/var/certbot/conf"
LOCK_FILE="$ROOT/var/certbot/operation.lock"
exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  echo "FAIL: another certificate operation is running"
  exit 1
fi

detect_ip() {
  local ip
  ip="$(curl -fsS --max-time 5 https://api.ipify.org 2>/dev/null || true)"
  if [[ -z "$ip" ]]; then
    ip="$(curl -fsS --max-time 5 https://ifconfig.me 2>/dev/null || true)"
  fi
  [[ -n "$ip" ]] || ip="$(hostname -I 2>/dev/null | awk '{print $1}')"
  echo "$ip"
}

PUBLIC_IP="${ADMIN_PUBLIC_IP:-$(detect_ip)}"
[[ -n "$PUBLIC_IP" ]] || { echo "FAIL: could not detect public IPv4"; exit 1; }
DASH_IP="${PUBLIC_IP//./-}"
ADMIN_HOST="${ADMIN_PUBLIC_HOST:-admin.${DASH_IP}.sslip.io}"

render() {
  local template="$1" dest="$2"
  sed "s/__ADMIN_PUBLIC_HOST__/${ADMIN_HOST}/g" "$template" > "$dest"
}

upsert_env() {
  local key="$1" val="$2" env_file="$ROOT/.env"
  touch "$env_file"
  chmod 600 "$env_file"
  python3 - "$env_file" "$key" "$val" <<'PY'
import sys
path, key, val = sys.argv[1], sys.argv[2], sys.argv[3]
lines = open(path, encoding="utf-8").read().splitlines()
out, found = [], False
for line in lines:
    if line.startswith(key + "="):
        out.append(f"{key}={val}")
        found = True
    else:
        out.append(line)
if not found:
    out.append(f"{key}={val}")
open(path, "w", encoding="utf-8").write("\n".join(out) + "\n")
PY
}

echo "admin_tls: host=${ADMIN_HOST} ip=${PUBLIC_IP}"

# Always render HTTP redirect + ACME server for the Admin hostname.
render "$ROOT/infra/nginx/admin-http.conf.template" "$ROOT/var/nginx/hamsu/admin-http.conf"

CERT_LIVE="$ROOT/var/certbot/conf/live/${ADMIN_HOST}"
if [[ -f "$CERT_LIVE/fullchain.pem" && -f "$CERT_LIVE/privkey.pem" ]]; then
  render "$ROOT/infra/nginx/admin-https.conf.template" "$ROOT/var/nginx/hamsu/admin-https.conf"
  echo "admin_tls: existing certificate present"
else
  # Empty HTTPS include so nginx starts before first issuance.
  cp "$ROOT/infra/nginx/admin-https-disabled.conf" "$ROOT/var/nginx/hamsu/admin-https.conf"
  echo "admin_tls: HTTPS include disabled until certificate issued"
fi

"${COMPOSE[@]}" up -d --force-recreate --no-deps edge-proxy

# Obtain / renew certificate (HTTP-01 via webroot on :80).
# Pin: latest stable certbot v5.11.0 (2026-12-15 upstream GitHub release + Docker Hub digest).
CERTBOT_IMAGE="${CERTBOT_IMAGE:-certbot/certbot:v5.11.0@sha256:4f127fb6dd85678252f90895a50ff724508d0623f159c8c846fb4203a012b430}"
echo "admin_tls: certbot_image=${CERTBOT_IMAGE}"
docker pull "$CERTBOT_IMAGE" >/dev/null

docker run --rm \
  -v "$ROOT/var/certbot/www:/var/www/certbot" \
  -v "$ROOT/var/certbot/conf:/etc/letsencrypt" \
  "$CERTBOT_IMAGE" \
  certonly --webroot -w /var/www/certbot \
  --cert-name "$ADMIN_HOST" \
  -d "$ADMIN_HOST" \
  --agree-tos --register-unsafely-without-email --non-interactive \
  --keep-until-expiring

[[ -f "$CERT_LIVE/fullchain.pem" && -f "$CERT_LIVE/privkey.pem" ]] || {
  echo "FAIL: certificate files missing after certbot"
  exit 1
}

render "$ROOT/infra/nginx/admin-https.conf.template" "$ROOT/var/nginx/hamsu/admin-https.conf"
"${COMPOSE[@]}" exec -T edge-proxy nginx -t
"${COMPOSE[@]}" exec -T edge-proxy nginx -s reload

ORIGIN="https://${ADMIN_HOST}"
upsert_env ADMIN_PUBLIC_HOST "$ADMIN_HOST"
upsert_env ADMIN_PANEL_ORIGIN "$ORIGIN"
upsert_env ADMIN_COOKIE_SECURE true
# Keep tunnel path documented; public Admin no longer requires it.
upsert_env ADMIN_PUBLIC_URL "$ORIGIN"

# Recreate admin-panel so origin + Secure cookie policy apply.
"${COMPOSE[@]}" up -d --force-recreate --no-deps admin-panel
# Refresh edge upstream after admin recreate.
"${COMPOSE[@]}" up -d --force-recreate --no-deps edge-proxy
"${COMPOSE[@]}" exec -T edge-proxy nginx -t
"${COMPOSE[@]}" exec -T edge-proxy nginx -s reload || true

echo "admin_tls: PASS"
echo "ADMIN_PUBLIC_URL=${ORIGIN}"
echo "ADMIN_LOGIN_URL=${ORIGIN}/login"
