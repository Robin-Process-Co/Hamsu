#!/usr/bin/env bash
# Development HTTPS for https://app-hamsu.com/ (D-135).
# check: DNS only. prepare: pre-certificate edge, no certbot. issue: certificate after DNS matches.
# Does not change the Admin hostname, certificates, authentication, or containers.
set -euo pipefail

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
cd "$ROOT"
COMPOSE=(docker compose -f docker-compose.dev.yml -f docker-compose.vault.yml)
MAIN_HOST="${MAIN_PUBLIC_HOST:-app-hamsu.com}"
ORIGIN="https://${MAIN_HOST}"
CERTBOT_IMAGE="${CERTBOT_IMAGE:-certbot/certbot:v5.11.0@sha256:4f127fb6dd85678252f90895a50ff724508d0623f159c8c846fb4203a012b430}"
CMD="${1:-check}"

mkdir -p "$ROOT/var/nginx/hamsu" "$ROOT/var/certbot/www" "$ROOT/var/certbot/conf"

public_ip() {
  curl -fsS --max-time 5 https://api.ipify.org 2>/dev/null || true
}

nameservers() {
  dig +short NS "$MAIN_HOST" | sed 's/\.$//' | awk 'NF'
}

records_from_authorities() {
  local qtype="$1"
  local ns
  local tmp
  local any=0
  tmp="$(mktemp)"
  while IFS= read -r ns; do
    [[ -n "$ns" ]] || continue
    any=1
    dig +short "$qtype" "$MAIN_HOST" @"$ns" >> "$tmp" || true
  done < <(nameservers)
  if [[ "$any" -eq 0 ]]; then
    rm -f "$tmp"
    return 1
  fi
  awk 'NF' "$tmp" | sort -u
  rm -f "$tmp"
}

check_dns() {
  local server_ip
  local ns_count
  local a_line
  local aaaa_line
  local caa_line
  local recursive
  local failed=0
  server_ip="$(public_ip)"
  echo "main_tls_check: host=${MAIN_HOST} server=${server_ip:-none}"
  if [[ -z "$server_ip" ]]; then
    echo "BLOCKER: could not read this server public IPv4"
    return 2
  fi
  ns_count="$(nameservers | awk 'NF{n++} END{print n+0}')"
  if [[ "$ns_count" -lt 1 ]]; then
    echo "BLOCKER: no authoritative nameserver for ${MAIN_HOST}"
    return 2
  fi
  echo "main_tls_check: nameservers=$(nameservers | paste -sd, -)"
  echo "main_tls_check: authoritative_A=$(records_from_authorities A | paste -sd, -)"
  if [[ -z "$(records_from_authorities A)" ]]; then
    echo "BLOCKER: authoritative nameservers returned no A record"
    failed=1
  fi
  while IFS= read -r a_line; do
    [[ -n "$a_line" ]] || continue
    if [[ "$a_line" != "$server_ip" ]]; then
      echo "BLOCKER: authoritative A ${a_line} is not ${server_ip}"
      failed=1
    fi
  done < <(records_from_authorities A)
  aaaa_line="$(records_from_authorities AAAA || true)"
  if [[ -n "$aaaa_line" ]]; then
    echo "BLOCKER: AAAA is published and this cutover is IPv4-only"
    echo "$aaaa_line"
    failed=1
  else
    echo "main_tls_check: authoritative_AAAA=none"
  fi
  caa_line="$(records_from_authorities CAA || true)"
  if [[ -n "$caa_line" ]] && ! grep -Eq 'issue(wild)? "letsencrypt.org"' <<< "$caa_line"; then
    echo "BLOCKER: CAA does not allow letsencrypt.org"
    echo "$caa_line"
    failed=1
  else
    echo "main_tls_check: authoritative_CAA=${caa_line:-none}"
  fi
  for recursive in 1.1.1.1 8.8.8.8; do
    echo "main_tls_check: resolver_${recursive}_A=$(dig +short A "$MAIN_HOST" @"$recursive" | paste -sd, -)"
  done
  if [[ "$failed" -ne 0 ]]; then
    return 2
  fi
  echo "main_tls_check: PASS"
}

render() {
  sed "s/__MAIN_PUBLIC_HOST__/${MAIN_HOST}/g" "$1" > "$2"
}

reload_edge() {
  "${COMPOSE[@]}" exec -T edge-proxy nginx -t
  "${COMPOSE[@]}" exec -T edge-proxy nginx -s reload
}

prepare_edge() {
  local stamp
  local bak
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  bak="$ROOT/var/backups/edge-${stamp}"
  mkdir -p "$bak"
  cp -a "$ROOT/infra/nginx/edge.conf" "$bak/edge.conf"
  mkdir -p "$bak/hamsu"
  cp -a "$ROOT/var/nginx/hamsu/." "$bak/hamsu/"
  render "$ROOT/infra/nginx/main-http.conf.template" "$ROOT/var/nginx/hamsu/main-http.conf"
  cp "$ROOT/infra/nginx/main-https-disabled.conf" "$ROOT/var/nginx/hamsu/main-https.conf"
  if ! "${COMPOSE[@]}" exec -T edge-proxy nginx -t; then
    cp -a "$bak/edge.conf" "$ROOT/infra/nginx/edge.conf"
    cp -a "$bak/hamsu/." "$ROOT/var/nginx/hamsu/"
    echo "FAIL: nginx -t failed; previous edge files restored; not reloaded"
    return 1
  fi
  "${COMPOSE[@]}" exec -T edge-proxy nginx -s reload
  echo "main_tls_prepare: PASS backup=${bak}"
}

issue_cert() {
  local cert_live
  check_dns
  prepare_edge
  cert_live="$ROOT/var/certbot/conf/live/${MAIN_HOST}"
  docker pull "$CERTBOT_IMAGE" >/dev/null
  docker run --rm \
    -v "$ROOT/var/certbot/www:/var/www/certbot" \
    -v "$ROOT/var/certbot/conf:/etc/letsencrypt" \
    "$CERTBOT_IMAGE" \
    certonly --webroot -w /var/www/certbot \
    -d "$MAIN_HOST" \
    --agree-tos --register-unsafely-without-email --non-interactive \
    --keep-until-expiring
  [[ -f "$cert_live/fullchain.pem" && -f "$cert_live/privkey.pem" ]] || {
    echo "FAIL: certificate files missing after certbot"
    return 1
  }
  render "$ROOT/infra/nginx/main-https.conf.template" "$ROOT/var/nginx/hamsu/main-https.conf"
  reload_edge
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
  docker run --rm \
    -v "$ROOT/var/certbot/www:/var/www/certbot" \
    -v "$ROOT/var/certbot/conf:/etc/letsencrypt" \
    "$CERTBOT_IMAGE" \
    renew --webroot -w /var/www/certbot --dry-run
  cat > /etc/cron.d/hamsu-main-certbot <<EOF
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
17 3 * * * root docker run --rm -v ${ROOT}/var/certbot/www:/var/www/certbot -v ${ROOT}/var/certbot/conf:/etc/letsencrypt ${CERTBOT_IMAGE} renew --webroot -w /var/www/certbot --quiet && docker exec \$(docker ps -qf name=edge-proxy | head -n 1) nginx -s reload
EOF
  chmod 644 /etc/cron.d/hamsu-main-certbot
  echo "main_tls_issue: PASS ${ORIGIN}"
  echo "NEXT: recreate identity-service with both Compose files so the new public URLs load. Do not recreate Admin."
}

case "$CMD" in
  check) check_dns || exit $? ;;
  prepare) prepare_edge || exit $? ;;
  issue) issue_cert || exit $? ;;
  *)
    echo "usage: $0 {check|prepare|issue}" >&2
    exit 1
    ;;
esac
