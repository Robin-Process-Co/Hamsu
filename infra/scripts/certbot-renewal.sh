#!/usr/bin/env bash
# Scheduled Let's Encrypt renewal and expiry monitoring for the edge certificates
# (D-132, D-135, Admin domain decision). Runs on the development VPS host from cron.
#
#   renew <cert-name>   Normal certbot eligibility for one certificate. Reloads the edge
#                       only when that certificate actually changed (fingerprint change),
#                       or when an earlier reload is still pending. nginx -t gates every reload.
#   monitor             On-disk and served certificate checks for every configured name.
#                       Logging only: writes to stdout and syslog, sends no email or SMS.
#
# certbot runs in the hardened image with only the webroot and certificate store mounted.
# It never receives the Docker socket. Prints no private keys or account data.
set -euo pipefail

renewal_init() {
  ROOT="${HAMSU_ROOT:-${ROOT:-/opt/hamsu}}"
  CERTBOT_IMAGE="${CERTBOT_IMAGE:-hamsu/certbot:5.12.1}"
  CERT_DIR="$ROOT/var/certbot/conf/live"
  STATE_DIR="$ROOT/var/certbot"
  LOCK_FILE="$STATE_DIR/operation.lock"
  LOCK_WAIT="${HAMSU_CERT_LOCK_WAIT:-900}"
  EDGE_ADDR="${HAMSU_EDGE_ADDR:-127.0.0.1}"
  local compose_files
  compose_files="$(HAMSU_ROOT="$ROOT" bash "$(dirname "${BASH_SOURCE[0]}")/compose-files.sh")" || return 2
  read -ra COMPOSE <<<"$compose_files"
  local plane file
  NAME_FILES=()
  for plane in main admin; do
    file="$(HAMSU_ROOT="$ROOT" bash "$(dirname "${BASH_SOURCE[0]}")/compose-files.sh" "$plane")" || return 2
    NAME_FILES+=("$file")
  done
}

log() {
  printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"
  logger -t hamsu-certbot -- "$*" 2>/dev/null || true
}

# Certificate names come from the approved public address files. Nothing else is renewed.
configured_names() {
  local f key
  for f in "${NAME_FILES[@]}"; do
    [[ -f "$f" ]] || continue
    for key in MAIN_PUBLIC_HOST ADMIN_PUBLIC_HOST; do
      awk -F= -v k="$key" '$1==k {print $2}' "$f"
    done
  done | awk 'NF' | sort -u
}

valid_name() {
  [[ "$1" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]]
}

disk_fingerprint() {
  local pem="$CERT_DIR/$1/cert.pem"
  [[ -s "$pem" ]] || return 1
  openssl x509 -in "$pem" -noout -fingerprint -sha256 | sed 's/^.*=//'
}

served_fingerprint() {
  echo | timeout 10 openssl s_client -connect "${EDGE_ADDR}:443" -servername "$1" 2>/dev/null \
    | openssl x509 -noout -fingerprint -sha256 2>/dev/null | sed 's/^.*=//'
}

# 0 when the served chain verifies against the host trust store for this exact name.
served_chain_ok() {
  echo | timeout 10 openssl s_client -connect "${EDGE_ADDR}:443" -servername "$1" \
    -verify_return_error -verify_hostname "$1" 2>&1 | grep -q 'Verify return code: 0 (ok)'
}

run_certbot_renew() {
  docker run --rm \
    -v "$ROOT/var/certbot/www:/var/www/certbot" \
    -v "$ROOT/var/certbot/conf:/etc/letsencrypt" \
    "$CERTBOT_IMAGE" \
    renew --cert-name "$1" --webroot -w /var/www/certbot --quiet "${@:2}"
}

nginx_test() {
  "${COMPOSE[@]}" exec -T edge-proxy nginx -t >/dev/null 2>&1
}

nginx_reload() {
  "${COMPOSE[@]}" exec -T edge-proxy nginx -s reload >/dev/null 2>&1
}

pending_file() { printf '%s/%s.reload-pending\n' "$STATE_DIR" "$1"; }
failure_file() { printf '%s/%s.last-failure\n' "$STATE_DIR" "$1"; }

record_failure() {
  local name="$1" why="$2"
  printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$why" > "$(failure_file "$name")"
  log "renew ${name}: FAIL ${why}"
}

# Reload the edge for a changed certificate, then confirm the edge serves it.
apply_pending_reload() {
  local name="$1" want got
  want="$(disk_fingerprint "$name")" || { record_failure "$name" "certificate missing on disk"; return 1; }
  if ! nginx_test; then
    record_failure "$name" "nginx -t failed; reload stays pending"
    return 1
  fi
  if ! nginx_reload; then
    record_failure "$name" "nginx reload failed; reload stays pending"
    return 1
  fi
  sleep "${HAMSU_RELOAD_SETTLE:-2}"
  got="$(served_fingerprint "$name" || true)"
  if [[ "$got" != "$want" ]]; then
    record_failure "$name" "served certificate does not match disk after reload; reload stays pending"
    return 1
  fi
  rm -f "$(pending_file "$name")" "$(failure_file "$name")"
  log "renew ${name}: reloaded edge and verified served certificate"
}

renew_one() {
  local name="$1" before after
  renewal_init
  valid_name "$name" || { log "renew: refused invalid certificate name"; return 2; }
  if ! configured_names | grep -qxF -- "$name"; then
    log "renew ${name}: refused; not an approved certificate name"
    return 2
  fi
  exec 9>"$LOCK_FILE"
  if ! flock -w "$LOCK_WAIT" 9; then
    log "renew ${name}: SKIP another certificate operation holds the lock; next schedule retries"
    return 75
  fi
  before="$(disk_fingerprint "$name")" || { record_failure "$name" "certificate missing on disk"; return 1; }
  if ! run_certbot_renew "$name"; then
    # certbot keeps the current lineage when renewal fails, so the valid certificate stays.
    record_failure "$name" "certbot renew failed; current certificate kept"
    if [[ -f "$(pending_file "$name")" ]]; then
      apply_pending_reload "$name" || true
    fi
    return 1
  fi
  after="$(disk_fingerprint "$name")" || { record_failure "$name" "certificate missing after renew"; return 1; }
  if [[ "$after" != "$before" ]]; then
    printf '%s\n' "$after" > "$(pending_file "$name")"
    log "renew ${name}: certificate replaced; reload required"
  fi
  if [[ -f "$(pending_file "$name")" ]]; then
    apply_pending_reload "$name" || return 1
    return 0
  fi
  rm -f "$(failure_file "$name")"
  log "renew ${name}: not due; edge not reloaded"
}

# Days of validity left, rounded down. Negative when expired.
days_left() {
  local pem="$CERT_DIR/$1/cert.pem" end now
  end="$(openssl x509 -in "$pem" -noout -enddate | sed 's/^notAfter=//')"
  end="$(date -u -d "$end" +%s)"
  now="$(date -u +%s)"
  echo $(( (end - now) / 86400 ))
}

# Threshold bands from the owner task: 30, 14, 7, 3 days, and expired.
expiry_level() {
  local d="$1"
  if (( d < 0 )); then echo EXPIRED
  elif (( d < 3 )); then echo CRITICAL_3D
  elif (( d < 7 )); then echo WARN_7D
  elif (( d < 14 )); then echo WARN_14D
  elif (( d < 30 )); then echo WARN_30D
  else echo OK
  fi
}

monitor() {
  local name d level disk served issues=0 cron_file
  renewal_init
  cron_file="${HAMSU_CRON_FILE:-/etc/cron.d/hamsu-certbot}"
  while IFS= read -r name; do
    [[ -n "$name" ]] || continue
    if ! disk="$(disk_fingerprint "$name")"; then
      log "monitor ${name}: MISSING certificate on disk"
      issues=1
      continue
    fi
    d="$(days_left "$name")"
    level="$(expiry_level "$d")"
    [[ "$level" == OK ]] || issues=1
    served="$(served_fingerprint "$name" || true)"
    if [[ -z "$served" ]]; then
      log "monitor ${name}: days_left=${d} level=${level} served=NONE"
      issues=1
    elif [[ "$served" != "$disk" ]]; then
      log "monitor ${name}: days_left=${d} level=${level} served=MISMATCH"
      issues=1
    elif ! served_chain_ok "$name"; then
      log "monitor ${name}: days_left=${d} level=${level} served=match chain=INVALID"
      issues=1
    else
      log "monitor ${name}: days_left=${d} level=${level} served=match chain=ok"
    fi
    if [[ -f "$(pending_file "$name")" ]]; then
      log "monitor ${name}: reload pending"
      issues=1
    fi
    if [[ -f "$(failure_file "$name")" ]]; then
      log "monitor ${name}: last renewal failure: $(cut -c1-160 "$(failure_file "$name")")"
      issues=1
    fi
    if ! grep -qF -- "certbot-renewal.sh renew ${name} " "$cron_file" 2>/dev/null; then
      log "monitor ${name}: renewal job MISSING"
      issues=1
    fi
  done < <(configured_names)
  [[ "$issues" -eq 0 ]] && log "monitor: all certificates OK" || log "monitor: attention required"
  return "$issues"
}

main() {
  case "${1:-}" in
    renew) shift; renew_one "${1:?certificate name required}" ;;
    monitor) monitor ;;
    *) echo "usage: $0 {renew <cert-name>|monitor}" >&2; return 2 ;;
  esac
}

if [[ "${HAMSU_TLS_UNDER_TEST:-}" != "1" ]]; then
  main "$@"
fi
