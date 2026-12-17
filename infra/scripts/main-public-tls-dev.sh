#!/usr/bin/env bash
# Issue or renew development HTTPS for the main application at https://app-hamsu.com/
# Uses the same certbot webroot approach as Admin. Does not change the Admin hostname,
# Admin certificates, or Admin containers. Does not print private keys.
set -euo pipefail

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
cd "$ROOT"
COMPOSE=(docker compose -f docker-compose.dev.yml -f docker-compose.vault.yml)
MAIN_HOST="${MAIN_PUBLIC_HOST:-app-hamsu.com}"
ORIGIN="https://${MAIN_HOST}"
CERTBOT_IMAGE="${CERTBOT_IMAGE:-certbot/certbot:v5.11.0@sha256:4f127fb6dd85678252f90895a50ff724508d0623f159c8c846fb4203a012b430}"

mkdir -p "$ROOT/var/nginx/hamsu" "$ROOT/var/certbot/www" "$ROOT/var/certbot/conf"

public_ip() {
  local ip
  ip="$(curl -fsS --max-time 5 https://api.ipify.org 2>/dev/null || true)"
  if [[ -z "$ip" ]]; then
    ip="$(hostname -I 2>/dev/null | awk '{print $1}')"
  fi
  echo "$ip"
}

# Gate on the authoritative nameservers. A recursive answer, including this host's
# resolver, can disagree and must not be allowed to start certbot.
authoritative_as() {
  local ns
  ns="$(dig +short NS "$MAIN_HOST" | sed 's/\.$//' | head -n 1)"
  if [[ -z "$ns" ]]; then
    return 1
  fi
  dig +short NS "$MAIN_HOST" | sed 's/\.$//' | while read -r ns; do
    [[ -n "$ns" ]] || continue
    dig +short A "$MAIN_HOST" @"$ns"
  done | awk 'NF {print}' | sort -u
}

SERVER_IP="$(public_ip)"
mapfile -t DNS_IPS < <(authoritative_as || true)
echo "main_tls: host=${MAIN_HOST} authoritative=${DNS_IPS[*]:-none} server=${SERVER_IP:-none}"
if [[ -z "$SERVER_IP" || ${#DNS_IPS[@]} -ne 1 || "${DNS_IPS[0]}" != "$SERVER_IP" ]]; then
  echo "BLOCKER: authoritative A for ${MAIN_HOST} is not this server. Refusing certificate issuance."
  exit 2
fi

render() {
  sed "s/__MAIN_PUBLIC_HOST__/${MAIN_HOST}/g" "$1" > "$2"
}

render "$ROOT/infra/nginx/main-http.conf.template" "$ROOT/var/nginx/hamsu/main-http.conf"
CERT_LIVE="$ROOT/var/certbot/conf/live/${MAIN_HOST}"
if [[ -f "$CERT_LIVE/fullchain.pem" && -f "$CERT_LIVE/privkey.pem" ]]; then
  render "$ROOT/infra/nginx/main-https.conf.template" "$ROOT/var/nginx/hamsu/main-https.conf"
else
  cp "$ROOT/infra/nginx/main-https-disabled.conf" "$ROOT/var/nginx/hamsu/main-https.conf"
fi

"${COMPOSE[@]}" exec -T edge-proxy nginx -t
"${COMPOSE[@]}" up -d --force-recreate --no-deps edge-proxy
"${COMPOSE[@]}" exec -T edge-proxy nginx -t

docker pull "$CERTBOT_IMAGE" >/dev/null
docker run --rm \
  -v "$ROOT/var/certbot/www:/var/www/certbot" \
  -v "$ROOT/var/certbot/conf:/etc/letsencrypt" \
  "$CERTBOT_IMAGE" \
  certonly --webroot -w /var/www/certbot \
  -d "$MAIN_HOST" \
  --agree-tos --register-unsafely-without-email --non-interactive \
  --keep-until-expiring

[[ -f "$CERT_LIVE/fullchain.pem" && -f "$CERT_LIVE/privkey.pem" ]] || {
  echo "FAIL: certificate files missing after certbot"
  exit 1
}

render "$ROOT/infra/nginx/main-https.conf.template" "$ROOT/var/nginx/hamsu/main-https.conf"
"${COMPOSE[@]}" exec -T edge-proxy nginx -t
"${COMPOSE[@]}" exec -T edge-proxy nginx -s reload

python3 - "$ROOT/.env" PUBLIC_APP_URL "$ORIGIN" PWA_ORIGIN "$ORIGIN" <<'PY'
import sys
path = sys.argv[1]
pairs = list(zip(sys.argv[2::2], sys.argv[3::2]))
lines = open(path, encoding="utf-8").read().splitlines() if __import__("os").path.exists(path) else []
keys = {k for k, _ in pairs}
out, seen = [], set()
for line in lines:
    key = line.split("=", 1)[0]
    if key in keys:
        val = dict(pairs)[key]
        out.append(f"{key}={val}")
        seen.add(key)
    else:
        out.append(line)
for key, val in pairs:
    if key not in seen:
        out.append(f"{key}={val}")
open(path, "w", encoding="utf-8").write("\n".join(out) + "\n")
PY
chmod 600 "$ROOT/.env"

# Renew every certificate already on disk (Admin and main). Do not delete Admin material.
docker run --rm \
  -v "$ROOT/var/certbot/www:/var/www/certbot" \
  -v "$ROOT/var/certbot/conf:/etc/letsencrypt" \
  "$CERTBOT_IMAGE" \
  renew --webroot -w /var/www/certbot --dry-run

cid="$(docker ps -qf name=edge-proxy | head -n 1)"
if [[ -n "$cid" ]]; then
  docker exec "$cid" nginx -s reload
fi
CRON_FILE="/etc/cron.d/hamsu-main-certbot"
cat > "$CRON_FILE" <<EOF
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
17 3 * * * root docker run --rm -v ${ROOT}/var/certbot/www:/var/www/certbot -v ${ROOT}/var/certbot/conf:/etc/letsencrypt ${CERTBOT_IMAGE} renew --webroot -w /var/www/certbot --quiet && docker exec \$(docker ps -qf name=edge-proxy | head -n 1) nginx -s reload
EOF
chmod 644 "$CRON_FILE"

echo "main_tls: PASS ${ORIGIN}"
