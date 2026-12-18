#!/usr/bin/env bash
# Issue development Main PWA HTTPS (Let's Encrypt, sslip.io) without touching Admin TLS.
# Reuses the certbot image already pinned for Admin public TLS. Does not print private keys.
# Does not bypass certificate verification and does not install a private CA.
set -euo pipefail

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
NGINX_SRC="$(cd "$SCRIPT_DIR/../nginx" && pwd)"
COMPOSE=(docker compose -f docker-compose.dev.yml -f docker-compose.vault.yml)

mkdir -p "$ROOT/var/nginx/hamsu" "$ROOT/var/certbot/www" "$ROOT/var/certbot/conf"
cp "$NGINX_SRC/main-https-disabled.conf" "$ROOT/var/nginx/hamsu/main-https.conf"
cp "$NGINX_SRC/main-https.conf.template" "$ROOT/infra/nginx/main-https.conf.template"
cp "$NGINX_SRC/edge.conf" "$ROOT/infra/nginx/edge.conf"

detect_ip() {
  local ip
  ip="$(curl -fsS --max-time 5 https://api.ipify.org 2>/dev/null || true)"
  if [[ -z "$ip" ]]; then
    ip="$(curl -fsS --max-time 5 https://ifconfig.me 2>/dev/null || true)"
  fi
  [[ -n "$ip" ]] || ip="$(hostname -I 2>/dev/null | awk '{print $1}')"
  echo "$ip"
}

PUBLIC_IP="${MAIN_PUBLIC_IP:-$(detect_ip)}"
[[ -n "$PUBLIC_IP" ]] || { echo "FAIL: could not detect public IPv4"; exit 1; }
DASH_IP="${PUBLIC_IP//./-}"
MAIN_HOST="${MAIN_PUBLIC_HOST:-app.${DASH_IP}.sslip.io}"

cd "$ROOT"
"${COMPOSE[@]}" exec -T edge-proxy nginx -t
"${COMPOSE[@]}" exec -T edge-proxy nginx -s reload

CERTBOT_IMAGE="${CERTBOT_IMAGE:-certbot/certbot:v5.11.0@sha256:4f127fb6dd85678252f90895a50ff724508d0623f159c8c846fb4203a012b430}"
echo "main_tls: host=${MAIN_HOST}"
docker pull "$CERTBOT_IMAGE" >/dev/null
docker run --rm \
  -v "$ROOT/var/certbot/www:/var/www/certbot" \
  -v "$ROOT/var/certbot/conf:/etc/letsencrypt" \
  "$CERTBOT_IMAGE" \
  certonly --webroot -w /var/www/certbot \
  -d "$MAIN_HOST" \
  --agree-tos --register-unsafely-without-email --non-interactive \
  --keep-until-expiring

CERT_LIVE="$ROOT/var/certbot/conf/live/${MAIN_HOST}"
[[ -f "$CERT_LIVE/fullchain.pem" && -f "$CERT_LIVE/privkey.pem" ]] || {
  echo "FAIL: certificate files missing after certbot"
  exit 1
}

sed "s/__MAIN_PUBLIC_HOST__/${MAIN_HOST}/g" \
  "$NGINX_SRC/main-https.conf.template" > "$ROOT/var/nginx/hamsu/main-https.conf"
"${COMPOSE[@]}" exec -T edge-proxy nginx -t
"${COMPOSE[@]}" exec -T edge-proxy nginx -s reload
echo "main_tls: PASS"
echo "MAIN_REGISTER_URL=https://${MAIN_HOST}/auth/register"
