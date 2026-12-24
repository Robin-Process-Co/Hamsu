#!/usr/bin/env bash
# Development HTTPS for the canonical public hostnames.
#   TLS_PROFILE=main  (default): https://app-hamsu.com/ (D-135)
#   TLS_PROFILE=admin           : https://norvex407.site/ (Admin domain decision), via admin-public-tls-dev.sh
# check: DNS only. prepare: edge files, no certbot. issue: certificate after DNS matches.
# legacy-redirect (admin only): send the old sslip Admin hostname to the canonical one.
# A profile never touches the other plane's hostname, certificate, or containers.
# Does not print environment values or private keys.
set -euo pipefail

tls_init() {
  ROOT="${HAMSU_ROOT:-${ROOT:-/opt/hamsu}}"
  TLS_PROFILE="${TLS_PROFILE:-main}"
  local prefix plane
  case "$TLS_PROFILE" in
    main) prefix=MAIN; plane=main ;;
    admin) prefix=ADMIN; plane=admin ;;
    *) echo "BLOCKER: unknown TLS profile"; return 2 ;;
  esac
  CONFIG_FILE="${HAMSU_PUBLIC_CONFIG:-$ROOT/infra/nginx/${plane}-public.env}"
  if [[ ! -f "$CONFIG_FILE" ]]; then
    echo "BLOCKER: approved public address file missing"
    return 2
  fi
  local cfg_host cfg_ip requested
  cfg_host="$(awk -F= -v k="${prefix}_PUBLIC_HOST" '$1==k {print $2}' "$CONFIG_FILE")"
  cfg_ip="$(awk -F= -v k="${prefix}_PUBLIC_IPV4" '$1==k {print $2}' "$CONFIG_FILE")"
  if [[ -z "$cfg_host" || -z "$cfg_ip" ]]; then
    echo "BLOCKER: approved public address file is incomplete"
    return 2
  fi
  local requested_var="${prefix}_PUBLIC_HOST"
  requested="${!requested_var:-}"
  if [[ -n "$requested" && "$requested" != "$cfg_host" ]]; then
    echo "BLOCKER: ${prefix}_PUBLIC_HOST does not match the approved host"
    return 2
  fi
  # Previous development hostname kept for transition (Admin only).
  LEGACY_HOST="$(awk -F= -v k="${prefix}_LEGACY_HOST" '$1==k {print $2}' "$CONFIG_FILE")"
  PLANE="$plane"
  PLACEHOLDER="__${prefix}_PUBLIC_HOST__"
  if [[ "$plane" == main ]]; then
    TRANSITION_RE='server_name app\..*\.sslip\.io;'
  else
    TRANSITION_RE='server_name admin\..*\.sslip\.io;'
  fi
  MAIN_HOST="$cfg_host"
  APPROVED_IPV4="$cfg_ip"
  if ! [[ "$APPROVED_IPV4" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; then
    echo "BLOCKER: approved IPv4 is not a dotted address"
    return 2
  fi
  ORIGIN="https://${MAIN_HOST}"
  # D-132: hardened local image built from infra/docker/certbot/Dockerfile, which pins
  # certbot v5.12.1 (latest upstream stable, 2026-12-17) by Docker Hub index digest.
  # Shared by the main and Admin profiles and by scheduled renewal.
  CERTBOT_IMAGE="${CERTBOT_IMAGE:-hamsu/certbot:5.12.1}"
  CERTBOT_CONTEXT="$ROOT/infra/docker/certbot"
  COMPOSE=(docker compose -f docker-compose.dev.yml -f docker-compose.vault.yml)
  CERT_LIVE="$ROOT/var/certbot/conf/live/${MAIN_HOST}"
  HTTPS_CONF="$ROOT/var/nginx/hamsu/${plane}-https.conf"
  HTTP_CONF="$ROOT/var/nginx/hamsu/${plane}-http.conf"
  LOCK_FILE="$ROOT/var/certbot/operation.lock"
  CRON_FILE="${HAMSU_CRON_FILE:-/etc/cron.d/hamsu-certbot}"
  LEGACY_CRON_FILE="${HAMSU_LEGACY_CRON_FILE:-/etc/cron.d/hamsu-main-certbot}"
  ENV_FILE="$ROOT/.env"
  mkdir -p "$ROOT/var/nginx/hamsu" "$ROOT/var/certbot/www" "$ROOT/var/certbot/conf"
}

public_ip() {
  curl -fsS --max-time 5 https://api.ipify.org
}

lookup_nameservers() {
  local raw rc=0 status names
  raw="$(dig +time=3 +tries=1 +noall +comments +answer NS "$MAIN_HOST" 2>&1)" || rc=$?
  if [[ "$rc" -ne 0 ]]; then
    echo "BLOCKER: NS lookup failed rc=${rc}" >&2
    return 1
  fi
  status="$(printf '%s\n' "$raw" | sed -n 's/.*status: \([A-Z0-9]*\).*/\1/p' | head -n 1)"
  if [[ "$status" != "NOERROR" ]]; then
    echo "BLOCKER: NS lookup status=${status:-missing}" >&2
    return 1
  fi
  names="$(printf '%s\n' "$raw" | awk 'NF && $1 !~ /^;/ && $4 == "NS" { print $5 }' | sed 's/\.$//' | awk 'NF' | sort -u)"
  if [[ -z "$names" ]]; then
    echo "BLOCKER: NS lookup returned no nameservers" >&2
    return 1
  fi
  printf '%s\n' "$names"
}

# stdout: status line, then zero or more answer lines.
# TIMEOUT, SERVFAIL, REFUSED, FORMERR, FAIL, NXDOMAIN, NO_AA, REFERRAL,
# and INCOMPLETE are lookup failures. NODATA is an authoritative empty
# answer. OK is a complete authoritative answer. NOERROR alone is not enough.
classify_dns_message() {
  local raw="$1" qtype="$2"
  local status flags answer_count body count
  status="$(printf '%s\n' "$raw" | sed -n 's/.*status: \([A-Z0-9]*\).*/\1/p' | head -n 1)"
  if [[ -z "$status" ]]; then
    printf 'FAIL\n'
    return 0
  fi
  case "$status" in
    NOERROR) ;;
    NXDOMAIN|SERVFAIL|REFUSED|FORMERR)
      printf '%s\n' "$status"
      return 0
      ;;
    *)
      printf 'FAIL\n'
      return 0
      ;;
  esac
  flags="$(printf '%s\n' "$raw" | sed -n 's/.*flags:[[:space:]]*\([^;]*\).*/\1/p' | head -n 1)"
  if [[ -z "$flags" ]]; then
    printf 'FAIL\n'
    return 0
  fi
  answer_count="$(printf '%s\n' "$raw" | sed -n 's/.*ANSWER:[[:space:]]*\([0-9][0-9]*\).*/\1/p' | head -n 1)"
  if [[ -z "$answer_count" ]]; then
    printf 'INCOMPLETE\n'
    return 0
  fi
  case " ${flags} " in
    *" tc "*) printf 'INCOMPLETE\n'; return 0 ;;
  esac
  if [[ "$qtype" == "CAA" ]]; then
    body="$(printf '%s\n' "$raw" | awk 'NF && $1 !~ /^;/ && $4 == "CAA" { $1=$2=$3=$4=""; sub(/^[[:space:]]+/, ""); print }')"
  else
    body="$(printf '%s\n' "$raw" | awk -v t="$qtype" 'NF && $1 !~ /^;/ && $4 == t { print $5 }')"
  fi
  count=0
  if [[ -n "$body" ]]; then
    count="$(printf '%s\n' "$body" | awk 'NF { c++ } END { print c + 0 }')"
  fi
  case " ${flags} " in
    *" aa "*) ;;
    *)
      if [[ "$answer_count" -eq 0 && "$count" -eq 0 ]]; then
        printf 'REFERRAL\n'
      else
        printf 'NO_AA\n'
      fi
      return 0
      ;;
  esac
  if [[ "$answer_count" -eq 0 && "$count" -eq 0 ]]; then
    printf 'NODATA\n'
    return 0
  fi
  if [[ "$answer_count" -ne "$count" || -z "$body" ]]; then
    printf 'INCOMPLETE\n'
    return 0
  fi
  printf 'OK\n%s\n' "$body"
}

dns_exchange() {
  local ns="$1" qtype="$2"
  local raw rc=0
  raw="$(dig +time=3 +tries=1 +norecurse +noall +comments +answer +authority @"$ns" "$qtype" "$MAIN_HOST" 2>&1)" || rc=$?
  if [[ "$rc" -eq 9 ]]; then
    printf 'TIMEOUT\n'
    return 0
  fi
  if [[ "$rc" -ne 0 ]]; then
    printf 'FAIL\n'
    return 0
  fi
  classify_dns_message "$raw" "$qtype"
}

dns_capture() {
  local out
  out="$(dns_exchange "$1" "$2")" || return 1
  DNS_STATUS="${out%%$'\n'*}"
  DNS_BODY="$(printf '%s\n' "$out" | tail -n +2)"
}

lookup_failed() {
  case "$1" in
    OK|NODATA) return 1 ;;
    *) return 0 ;;
  esac
}

# Non-wildcard HTTP-01 decision for app-hamsu.com.
# issuewild does not authorize or restrict this name.
# Results: absent, unrestricted, allow, deny, unresolved.
# unresolved means authorization could not be confirmed.
caa_nonwildcard_decision() {
  local line flags tag quoted issuer params param name value
  local has_issue=0 allows=0 saw_unresolved=0
  local critical known record_ok record_unresolved
  local parts
  if [[ -z "${1:-}" ]]; then
    printf 'absent\n'
    return 0
  fi
  while IFS= read -r line; do
    [[ -n "$line" ]] || continue
    flags="$(printf '%s\n' "$line" | awk '{ print $1 }')"
    tag="$(printf '%s\n' "$line" | awk '{ print $2 }' | tr '[:upper:]' '[:lower:]')"
    quoted="$(printf '%s\n' "$line" | sed -n 's/.*"\(.*\)".*/\1/p')"
    case "$flags" in
      ''|*[!0-9]*)
        printf 'unresolved\n'
        return 0
        ;;
    esac
    if (( (flags & 128) != 0 )); then
      critical=1
    else
      critical=0
    fi
    case "$tag" in
      issue|issuewild|iodef) known=1 ;;
      *) known=0 ;;
    esac
    if [[ "$known" -eq 0 && "$critical" -eq 1 ]]; then
      printf 'unresolved\n'
      return 0
    fi
    [[ "$tag" == "issue" ]] || continue
    has_issue=1
    issuer="${quoted%%;*}"
    if [[ "$quoted" == *";"* ]]; then
      params="${quoted#*;}"
    else
      params=""
    fi
    issuer="$(printf '%s' "$issuer" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]' | sed 's/\.$//')"
    [[ "$issuer" == "letsencrypt.org" ]] || continue
    record_ok=1
    record_unresolved=0
    if [[ -n "$params" ]]; then
      IFS=';' read -r -a parts <<< "$params"
      for param in "${parts[@]}"; do
        param="$(printf '%s' "$param" | tr -d '[:space:]')"
        [[ -n "$param" ]] || continue
        name="$(printf '%s' "${param%%=*}" | tr '[:upper:]' '[:lower:]')"
        value="$(printf '%s' "${param#*=}" | tr '[:upper:]' '[:lower:]')"
        if [[ "$param" != *"="* ]]; then
          record_ok=0
          record_unresolved=1
          continue
        fi
        case "$name" in
          validationmethods)
            case ",${value}," in
              *,http-01,*) ;;
              *) record_ok=0 ;;
            esac
            ;;
          accounturi)
            record_ok=0
            record_unresolved=1
            ;;
          *)
            record_ok=0
            record_unresolved=1
            ;;
        esac
      done
    fi
    if [[ "$record_ok" -eq 1 ]]; then
      allows=1
    elif [[ "$record_unresolved" -eq 1 ]]; then
      saw_unresolved=1
    fi
  done <<< "$1"
  if [[ "$allows" -eq 1 ]]; then
    printf 'allow\n'
    return 0
  fi
  if [[ "$has_issue" -eq 0 ]]; then
    printf 'unrestricted\n'
    return 0
  fi
  if [[ "$saw_unresolved" -eq 1 ]]; then
    printf 'unresolved\n'
    return 0
  fi
  printf 'deny\n'
}

# CAA lookup for an ancestor of MAIN_HOST through the host recursive resolver.
# stdout: status line (OK, NODATA, or a failure), then zero or more CAA lines.
# NXDOMAIN is treated as an empty set so tree climbing continues (RFC 8659 §3).
caa_parent_exchange() {
  local name="$1" raw rc=0 status flags body
  raw="$(dig +time=3 +tries=1 +noall +comments +answer CAA "$name" 2>&1)" || rc=$?
  if [[ "$rc" -ne 0 ]]; then
    printf 'FAIL\n'
    return 0
  fi
  status="$(printf '%s\n' "$raw" | sed -n 's/.*status: \([A-Z0-9]*\).*/\1/p' | head -n 1)"
  case "$status" in
    NOERROR|NXDOMAIN) ;;
    '') printf 'FAIL\n'; return 0 ;;
    *) printf '%s\n' "$status"; return 0 ;;
  esac
  flags="$(printf '%s\n' "$raw" | sed -n 's/.*flags:[[:space:]]*\([^;]*\).*/\1/p' | head -n 1)"
  case " ${flags} " in
    *" tc "*) printf 'INCOMPLETE\n'; return 0 ;;
  esac
  body="$(printf '%s\n' "$raw" | awk 'NF && $1 !~ /^;/ && $4 == "CAA" { $1=$2=$3=$4=""; sub(/^[[:space:]]+/, ""); print }')"
  if [[ -z "$body" ]]; then
    printf 'NODATA\n'
  else
    printf 'OK\n%s\n' "$body"
  fi
}

# RFC 8659 §3: an empty CAA set at the requested name inherits the nearest
# ancestor that has one. Sets CAA_PARENT_NAME and CAA_PARENT_BODY (both empty
# when no ancestor has CAA). Any lookup failure fails closed.
resolve_inherited_caa() {
  local name="$MAIN_HOST" out status
  CAA_PARENT_NAME=""
  CAA_PARENT_BODY=""
  while [[ "$name" == *.* ]]; do
    name="${name#*.}"
    out="$(caa_parent_exchange "$name")"
    status="${out%%$'\n'*}"
    case "$status" in
      NODATA)
        echo "main_tls_check: parent ${name} CAA=NODATA"
        ;;
      OK)
        CAA_PARENT_NAME="$name"
        CAA_PARENT_BODY="$(printf '%s\n' "$out" | tail -n +2 | awk 'NF' | sort -u)"
        return 0
        ;;
      *)
        echo "BLOCKER: parent CAA lookup ${status} at ${name}"
        return 1
        ;;
    esac
  done
}

check_dns() {
  local failed=0 observed ns_list ns
  local a_set aaaa_set caa_set first_a="" first_caa="" caa_seen=0 decision caa_source
  tls_init
  observed="$(public_ip 2>/dev/null || true)"
  echo "main_tls_check: host=${MAIN_HOST} approved=${APPROVED_IPV4} server=${observed:-none}"
  if [[ -z "$observed" ]]; then
    echo "BLOCKER: could not read this server public IPv4"
    failed=1
  elif [[ "$observed" != "$APPROVED_IPV4" ]]; then
    echo "BLOCKER: this server ${observed} is not the approved address ${APPROVED_IPV4}"
    failed=1
  fi
  if ! ns_list="$(lookup_nameservers)"; then
    return 2
  fi
  echo "main_tls_check: nameservers=$(printf '%s' "$ns_list" | paste -sd, -)"
  while IFS= read -r ns; do
    [[ -n "$ns" ]] || continue
    dns_capture "$ns" A || return 2
    if lookup_failed "$DNS_STATUS"; then
      echo "BLOCKER: A lookup ${DNS_STATUS} at ${ns}"
      failed=1
      continue
    fi
    if [[ "$DNS_STATUS" == "NODATA" ]]; then
      echo "BLOCKER: authoritative A at ${ns} is empty"
      failed=1
      continue
    fi
    a_set="$(printf '%s\n' "$DNS_BODY" | awk 'NF' | sort -u)"
    if [[ "$a_set" != "$APPROVED_IPV4" ]]; then
      echo "BLOCKER: authoritative A at ${ns} is not exactly ${APPROVED_IPV4}"
      printf '%s\n' "$a_set"
      failed=1
    fi
    if [[ -z "$first_a" ]]; then
      first_a="$a_set"
    elif [[ "$a_set" != "$first_a" ]]; then
      echo "BLOCKER: authoritative A answers disagree"
      failed=1
    fi
    dns_capture "$ns" AAAA || return 2
    if lookup_failed "$DNS_STATUS"; then
      echo "BLOCKER: AAAA lookup ${DNS_STATUS} at ${ns}"
      failed=1
      continue
    fi
    if [[ "$DNS_STATUS" == "OK" ]]; then
      aaaa_set="$(printf '%s\n' "$DNS_BODY" | awk 'NF' | sort -u)"
      echo "BLOCKER: unexpected AAAA at ${ns}"
      printf '%s\n' "$aaaa_set"
      failed=1
    else
      echo "main_tls_check: ${ns} AAAA=NODATA"
    fi
    dns_capture "$ns" CAA || return 2
    if lookup_failed "$DNS_STATUS"; then
      echo "BLOCKER: CAA lookup ${DNS_STATUS} at ${ns}"
      failed=1
      continue
    fi
    if [[ "$DNS_STATUS" == "NODATA" ]]; then
      caa_set=""
    else
      caa_set="$(printf '%s\n' "$DNS_BODY" | awk 'NF' | sort -u)"
    fi
    if [[ "$caa_seen" -eq 0 ]]; then
      first_caa="$caa_set"
      caa_seen=1
    elif [[ "$caa_set" != "$first_caa" ]]; then
      echo "BLOCKER: authoritative CAA answers disagree"
      failed=1
    fi
  done <<< "$ns_list"
  if [[ "$failed" -ne 0 ]]; then
    return 2
  fi
  caa_source="$MAIN_HOST"
  if [[ -z "$first_caa" ]]; then
    resolve_inherited_caa || return 2
    if [[ -n "$CAA_PARENT_NAME" ]]; then
      first_caa="$CAA_PARENT_BODY"
      caa_source="$CAA_PARENT_NAME"
    fi
  fi
  echo "main_tls_check: caa_source=${caa_source}"
  decision="$(caa_nonwildcard_decision "$first_caa")"
  echo "main_tls_check: caa_nonwildcard=${decision}"
  if [[ "$decision" == "deny" || "$decision" == "unresolved" ]]; then
    echo "BLOCKER: CAA result ${decision} does not confirm HTTP-01 issuance for the non-wildcard name"
    return 2
  fi
  report_public_resolvers || true
  echo "main_tls_check: PASS"
}

report_public_resolvers() {
  local resolver raw rc status addr
  for resolver in 1.1.1.1 8.8.8.8; do
    rc=0
    raw="$(dig +time=3 +tries=1 +noall +comments +answer @"$resolver" A "$MAIN_HOST" 2>&1)" || rc=$?
    if [[ "$rc" -ne 0 ]]; then
      echo "main_tls_check: resolver_${resolver}_A=LOOKUP_FAILED rc=${rc}"
      continue
    fi
    status="$(printf '%s\n' "$raw" | sed -n 's/.*status: \([A-Z0-9]*\).*/\1/p' | head -n 1)"
    if [[ "$status" != "NOERROR" ]]; then
      echo "main_tls_check: resolver_${resolver}_A=LOOKUP_FAILED status=${status:-missing}"
      continue
    fi
    addr="$(printf '%s\n' "$raw" | awk 'NF && $1 !~ /^;/ && $4 == "A" { print $5 }' | paste -sd, -)"
    echo "main_tls_check: resolver_${resolver}_A=${addr:-NODATA}"
  done
}

acquire_lock() {
  mkdir -p "$ROOT/var/certbot"
  exec 9>"$LOCK_FILE"
  if ! flock -n 9; then
    echo "BLOCKER: another certificate operation is running"
    return 1
  fi
}

https_is_live() {
  [[ -s "$CERT_LIVE/fullchain.pem" && -s "$CERT_LIVE/privkey.pem" ]] || return 1
  [[ -f "$HTTPS_CONF" ]] || return 1
  grep -q "ssl_certificate " "$HTTPS_CONF" || return 1
  grep -q "server_name ${MAIN_HOST};" "$HTTPS_CONF" || return 1
}

# The development sslip HTTPS server must stay up until the canonical
# certificate is active. A missing app-hamsu.com certificate is not a reason
# to replace that working server with the disabled stub.
main_https_active() {
  [[ -f "$HTTPS_CONF" ]] || return 1
  grep -q "ssl_certificate " "$HTTPS_CONF" || return 1
  grep -q "Placeholder until" "$HTTPS_CONF" && return 1
  grep -q "Placeholder when" "$HTTPS_CONF" && return 1
  grep -q "disabled until" "$HTTPS_CONF" && return 1
  return 0
}

transition_https_conf() {
  printf '%s\n' "$ROOT/var/nginx/hamsu/${PLANE}-https-sslip.conf"
}

preserve_transition_https() {
  local dest
  dest="$(transition_https_conf)"
  if [[ -f "$HTTPS_CONF" ]] && grep -q "$TRANSITION_RE" "$HTTPS_CONF" && ! grep -q "server_name ${MAIN_HOST};" "$HTTPS_CONF"; then
    cp -a "$HTTPS_CONF" "$dest"
  fi
}

backup_tree() {
  local stamp
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  BACKUP_DIR="$ROOT/var/backups/edge-${stamp}"
  mkdir -p "$BACKUP_DIR/hamsu"
  cp -a "$ROOT/infra/nginx/edge.conf" "$BACKUP_DIR/edge.conf"
  cp -a "$ROOT/var/nginx/hamsu/." "$BACKUP_DIR/hamsu/"
  if [[ -f "$ENV_FILE" ]]; then
    cp -a "$ENV_FILE" "$BACKUP_DIR/env"
  fi
  if [[ -f "$CRON_FILE" ]]; then
    cp -a "$CRON_FILE" "$BACKUP_DIR/cron"
  fi
  if [[ -f "$LEGACY_CRON_FILE" ]]; then
    cp -a "$LEGACY_CRON_FILE" "$BACKUP_DIR/legacy-cron"
  fi
}

restore_nginx() {
  cp -a "$BACKUP_DIR/edge.conf" "$ROOT/infra/nginx/edge.conf"
  cp -a "$BACKUP_DIR/hamsu/." "$ROOT/var/nginx/hamsu/"
}

restore_env() {
  if [[ -f "$BACKUP_DIR/env" ]]; then
    # Never bring back a revoked secret from an older backup (infra/security/revoked-secret-fingerprints.txt).
    python3 "$(cd "$(dirname "${BASH_SOURCE[0]}")/../security" && pwd)/env-revoked-guard.py" restore "$BACKUP_DIR/env" "$ENV_FILE"
  elif [[ -f "$ENV_FILE" ]]; then
    rm -f "$ENV_FILE"
  fi
}

restore_cron() {
  if [[ -f "$BACKUP_DIR/cron" ]]; then
    cp -a "$BACKUP_DIR/cron" "$CRON_FILE"
  elif [[ -f "$CRON_FILE" ]]; then
    rm -f "$CRON_FILE"
  fi
  if [[ -f "$BACKUP_DIR/legacy-cron" ]]; then
    cp -a "$BACKUP_DIR/legacy-cron" "$LEGACY_CRON_FILE"
  fi
}

# Admin keeps the previous hostname's HTTP server (ACME + redirect) next to the
# canonical one, so that name never falls through to the Main default server.
render_http() {
  sed "s/${PLACEHOLDER}/${MAIN_HOST}/g" "$ROOT/infra/nginx/${PLANE}-http.conf.template" > "$HTTP_CONF"
  if [[ -n "${LEGACY_HOST:-}" ]]; then
    printf '\n' >> "$HTTP_CONF"
    sed "s/${PLACEHOLDER}/${LEGACY_HOST}/g" "$ROOT/infra/nginx/${PLANE}-http.conf.template" >> "$HTTP_CONF"
  fi
}

render_https() {
  sed "s/${PLACEHOLDER}/${MAIN_HOST}/g" "$ROOT/infra/nginx/${PLANE}-https.conf.template" > "$HTTPS_CONF"
}

install_https_stub() {
  cp "$ROOT/infra/nginx/${PLANE}-https-disabled.conf" "$HTTPS_CONF"
}

nginx_test() {
  "${COMPOSE[@]}" exec -T edge-proxy nginx -t
}

nginx_reload() {
  "${COMPOSE[@]}" exec -T edge-proxy nginx -s reload
}

fail_reload_and_restore() {
  local why="$1"
  restore_nginx
  echo "FAIL: ${why}; previous edge files restored; backup retained at ${BACKUP_DIR}"
  if nginx_test && nginx_reload; then
    echo "FAIL: restored edge passed nginx -t and was reloaded"
  else
    echo "FAIL: restored edge was not verified by nginx -t and reload; backup retained at ${BACKUP_DIR}"
  fi
  return 1
}

apply_edge_files() {
  local keep_https="$1"
  render_http
  if [[ "$keep_https" == "keep" ]]; then
    : # Keep the working HTTPS server file. Do not re-render it onto a missing certificate.
  else
    install_https_stub
  fi
  if ! nginx_test; then
    restore_nginx
    echo "FAIL: nginx -t failed; previous edge files restored; not reloaded; backup retained at ${BACKUP_DIR}"
    return 1
  fi
  if ! nginx_reload; then
    fail_reload_and_restore "nginx reload failed"
    return 1
  fi
}

prepare_edge() {
  tls_init
  acquire_lock || return 1
  backup_tree
  preserve_transition_https
  if main_https_active; then
    apply_edge_files keep || return 1
  else
    apply_edge_files stub || return 1
  fi
  echo "main_tls_prepare: PASS backup=${BACKUP_DIR}"
}

# Build the hardened image once from its pinned Dockerfile; never pull a floating tag.
image_pull() {
  if docker image inspect "$CERTBOT_IMAGE" >/dev/null 2>&1; then
    return 0
  fi
  [[ -f "$CERTBOT_CONTEXT/Dockerfile" ]] || return 1
  docker build --pull=false -t "$CERTBOT_IMAGE" "$CERTBOT_CONTEXT" >/dev/null
}

certbot_issue() {
  docker run --rm \
    -v "$ROOT/var/certbot/www:/var/www/certbot" \
    -v "$ROOT/var/certbot/conf:/etc/letsencrypt" \
    "$CERTBOT_IMAGE" \
    certonly --webroot -w /var/www/certbot \
    --cert-name "$MAIN_HOST" \
    -d "$MAIN_HOST" \
    --agree-tos --register-unsafely-without-email --non-interactive \
    --keep-until-expiring
}

certbot_renew() {
  docker run --rm \
    -v "$ROOT/var/certbot/www:/var/www/certbot" \
    -v "$ROOT/var/certbot/conf:/etc/letsencrypt" \
    "$CERTBOT_IMAGE" \
    renew --cert-name "$MAIN_HOST" --webroot -w /var/www/certbot "$@"
}

write_env_values() {
  local pairs
  if [[ "$PLANE" == admin ]]; then
    # Admin origin keys only. ADMIN_MIDDLEWARE_ORIGIN stays on the in-container loopback.
    pairs=(ADMIN_PUBLIC_HOST "$MAIN_HOST" ADMIN_PUBLIC_URL "$ORIGIN"
      ADMIN_PANEL_ORIGIN "$ORIGIN" ADMIN_COOKIE_SECURE true)
  else
    pairs=(PUBLIC_APP_URL "$ORIGIN" PWA_ORIGIN "$ORIGIN" CORS_ORIGINS "$ORIGIN"
      KEYCLOAK_PUBLIC_BASE_URL "$ORIGIN" KEYCLOAK_ISSUER "${ORIGIN}/realms/hamsu-main"
      OIDC_REDIRECT_URI "${ORIGIN}/api/v1/auth/oidc/callback")
  fi
  python3 - "$ENV_FILE" "${pairs[@]}" <<'PY'
import os, stat, sys
path, pairs = sys.argv[1], list(zip(sys.argv[2::2], sys.argv[3::2]))
keys = {k for k, _ in pairs}
lines = open(path, encoding="utf-8").read().splitlines() if os.path.exists(path) else []
out, seen = [], set()
for line in lines:
    key = line.split("=", 1)[0]
    if key in keys:
        out.append(f"{key}={dict(pairs)[key]}")
        seen.add(key)
    else:
        out.append(line)
for key, val in pairs:
    if key not in seen:
        out.append(f"{key}={val}")
tmp = path + ".tmp"
with open(tmp, "w", encoding="utf-8") as fh:
    fh.write("\n".join(out) + "\n")
    fh.flush()
    os.fsync(fh.fileno())
if os.path.exists(path):
    st = os.stat(path)
    os.chmod(tmp, stat.S_IMODE(st.st_mode))
    try:
        os.chown(tmp, st.st_uid, st.st_gid)
    except PermissionError:
        pass
else:
    os.chmod(tmp, 0o600)
os.replace(tmp, path)
PY
}

# One schedule file for every approved certificate that exists on disk.
# Times are UTC (the host timezone is Etc/UTC). Each certificate is checked twice a day,
# at minutes that never overlap, and renews only when certbot finds it due.
schedule_slot() {
  case "$1" in
    main) printf '17 3,15' ;;
    admin) printf '47 3,15' ;;
  esac
}

write_cron() {
  local tmp dir plane f key name runner
  dir="$(dirname "$CRON_FILE")"
  mkdir -p "$dir"
  tmp="${CRON_FILE}.tmp"
  runner="${ROOT}/infra/scripts/certbot-renewal.sh"
  {
    printf 'SHELL=/bin/bash\n'
    printf 'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin\n'
    printf '# Hamsu certificate renewal and expiry monitoring. Times are UTC.\n'
    for plane in main admin; do
      f="$ROOT/infra/nginx/${plane}-public.env"
      [[ -f "$f" ]] || continue
      key="$(printf '%s' "$plane" | tr '[:lower:]' '[:upper:]')_PUBLIC_HOST"
      name="$(awk -F= -v k="$key" '$1==k {print $2}' "$f")"
      [[ -n "$name" && -d "$ROOT/var/certbot/conf/live/${name}" ]] || continue
      printf '%s * * * root /bin/bash %s renew %s 2>&1 >/dev/null | /usr/bin/logger -t hamsu-certbot\n' \
        "$(schedule_slot "$plane")" "$runner" "$name"
    done
    printf '7 6 * * * root /bin/bash %s monitor 2>&1 >/dev/null | /usr/bin/logger -t hamsu-certbot\n' "$runner"
  } > "$tmp"
  chmod 644 "$tmp"
  mv -f "$tmp" "$CRON_FILE"
  # The earlier main-only job reloaded the edge after every no-op renew. Remove it.
  if [[ "$LEGACY_CRON_FILE" != "$CRON_FILE" ]]; then
    rm -f "$LEGACY_CRON_FILE"
  fi
}

activate_https() {
  local previous="${BACKUP_DIR}/https-before-activate.conf"
  local transition
  cp -a "$HTTPS_CONF" "$previous"
  preserve_transition_https
  render_https
  transition="$(transition_https_conf)"
  if [[ -f "$transition" ]] && ! grep -q "$TRANSITION_RE" "$HTTPS_CONF"; then
    printf '\n' >> "$HTTPS_CONF"
    cat "$transition" >> "$HTTPS_CONF"
  fi
  if ! nginx_test; then
    cp -a "$previous" "$HTTPS_CONF"
    if ! nginx_test; then
      echo "FAIL: restored HTTPS configuration did not pass nginx -t; backup retained at ${BACKUP_DIR}"
      return 1
    fi
    echo "FAIL: nginx -t rejected the new HTTPS server; previous file restored; not reloaded; backup retained at ${BACKUP_DIR}"
    return 1
  fi
  if ! nginx_reload; then
    cp -a "$previous" "$HTTPS_CONF"
    echo "FAIL: nginx reload failed after HTTPS activation; previous file restored; backup retained at ${BACKUP_DIR}"
    if nginx_test && nginx_reload; then
      echo "FAIL: previous HTTPS server passed nginx -t and was reloaded"
    else
      echo "FAIL: previous HTTPS server was restored on disk; reload was not verified; backup retained at ${BACKUP_DIR}"
    fi
    return 1
  fi
  echo "main_tls_activate: reload verified; rollback copy retained at ${previous}"
}

issue_cert() {
  tls_init
  acquire_lock || return 1
  check_dns || return 1
  if ! image_pull; then
    echo "FAIL: certificate image was not retrieved; edge left unchanged"
    return 1
  fi
  backup_tree
  preserve_transition_https
  if main_https_active; then
    render_http
    if ! nginx_test; then
      restore_nginx
      echo "FAIL: nginx -t failed before issuance; previous edge restored; not reloaded; backup retained at ${BACKUP_DIR}"
      return 1
    fi
    if ! nginx_reload; then
      fail_reload_and_restore "nginx reload failed before issuance"
      return 1
    fi
  else
    apply_edge_files stub || return 1
  fi
  if ! certbot_issue; then
    echo "FAIL: certificate issuance failed; existing HTTPS server was left in place"
    return 1
  fi
  if ! activate_https; then
    return 1
  fi
  if ! write_env_values; then
    restore_env
    echo "RECOVERABLE: HTTPS for ${MAIN_HOST} is active and was left in place. Environment update failed and the previous environment was restored. Renewal cron was not installed. Backup retained at ${BACKUP_DIR}."
    return 1
  fi
  if ! certbot_renew --dry-run; then
    restore_env
    echo "RECOVERABLE: HTTPS for ${MAIN_HOST} is active and was left in place. Scoped renewal dry-run failed and the previous environment was restored. Renewal cron was not installed. Backup retained at ${BACKUP_DIR}."
    return 1
  fi
  if ! write_cron; then
    restore_env
    restore_cron
    echo "RECOVERABLE: HTTPS for ${MAIN_HOST} is active and was left in place. Cron installation failed. Previous environment and cron were restored. Backup retained at ${BACKUP_DIR}."
    return 1
  fi
  echo "${PLANE}_tls_issue: PASS ${ORIGIN}"
  if [[ "$PLANE" == admin ]]; then
    echo "NEXT: recreate admin-panel only (both Compose files, --no-deps --no-build), then nginx -t and reload the edge. Do not recreate Main services."
  else
    echo "NEXT: recreate identity-service with both Compose files so the new public URLs load. Do not recreate Admin."
  fi
}

# D-136.10: keep the already issued development origin available through environment
# configuration. This path never issues app-hamsu.com and never renews the Admin certificate.
issue_development_origin() {
  ROOT="${HAMSU_ROOT:-${ROOT:-/opt/hamsu}}"
  COMPOSE=(docker compose -f docker-compose.dev.yml -f docker-compose.vault.yml)
  mkdir -p "$ROOT/var/nginx/hamsu" "$ROOT/var/certbot/www" "$ROOT/var/certbot/conf"
  local observed dash host certbot cert_live
  observed="${MAIN_PUBLIC_IP:-$(public_ip)}"
  [[ -n "$observed" ]] || { echo "FAIL: could not detect public IPv4"; return 1; }
  dash="${observed//./-}"
  host="${MAIN_DEV_PUBLIC_HOST:-app.${dash}.sslip.io}"
  if [[ "$host" == "app-hamsu.com" ]]; then
    echo "BLOCKER: development issuance cannot target the canonical host"
    return 2
  fi
  certbot="${CERTBOT_IMAGE:-hamsu/certbot:5.12.1}"
  echo "main_tls_dev: host=${host}"
  docker image inspect "$certbot" >/dev/null 2>&1 \
    || docker build --pull=false -t "$certbot" "$ROOT/infra/docker/certbot" >/dev/null
  docker run --rm \
    -v "$ROOT/var/certbot/www:/var/www/certbot" \
    -v "$ROOT/var/certbot/conf:/etc/letsencrypt" \
    "$certbot" \
    certonly --webroot -w /var/www/certbot \
    --cert-name "$host" \
    -d "$host" \
    --agree-tos --register-unsafely-without-email --non-interactive \
    --keep-until-expiring
  cert_live="$ROOT/var/certbot/conf/live/${host}"
  [[ -f "$cert_live/fullchain.pem" && -f "$cert_live/privkey.pem" ]] || {
    echo "FAIL: development certificate files missing after certbot"
    return 1
  }
  sed "s/__MAIN_PUBLIC_HOST__/${host}/g" \
    "$ROOT/infra/nginx/main-https.conf.template" > "$ROOT/var/nginx/hamsu/main-https.conf"
  "${COMPOSE[@]}" exec -T edge-proxy nginx -t
  "${COMPOSE[@]}" exec -T edge-proxy nginx -s reload
  echo "main_tls_dev: PASS"
  echo "MAIN_DEV_REGISTER_URL=https://${host}/auth/register"
}

# Admin transition: after the canonical Admin hostname is verified, the previous
# sslip hostname keeps its own certificate but only redirects ordinary navigation.
# The query string is dropped so codes, tokens, or OTPs never cross hosts.
legacy_redirect() {
  local previous
  tls_init
  if [[ "$PLANE" != admin || -z "${LEGACY_HOST:-}" ]]; then
    echo "BLOCKER: legacy-redirect applies only to the Admin profile with a recorded legacy host"
    return 2
  fi
  acquire_lock || return 1
  https_is_live || { echo "BLOCKER: canonical Admin HTTPS is not active"; return 1; }
  [[ -s "$ROOT/var/certbot/conf/live/${LEGACY_HOST}/fullchain.pem" ]] || {
    echo "BLOCKER: legacy certificate missing; nothing to redirect"
    return 1
  }
  backup_tree
  previous="${BACKUP_DIR}/https-before-legacy-redirect.conf"
  cp -a "$HTTPS_CONF" "$previous"
  render_https
  printf '\n' >> "$HTTPS_CONF"
  sed -e "s/__ADMIN_LEGACY_HOST__/${LEGACY_HOST}/g" -e "s/__ADMIN_PUBLIC_HOST__/${MAIN_HOST}/g" \
    "$ROOT/infra/nginx/admin-legacy-redirect.conf.template" >> "$HTTPS_CONF"
  if ! nginx_test; then
    cp -a "$previous" "$HTTPS_CONF"
    echo "FAIL: nginx -t rejected the legacy redirect; previous file restored; not reloaded; backup retained at ${BACKUP_DIR}"
    return 1
  fi
  if ! nginx_reload; then
    cp -a "$previous" "$HTTPS_CONF"
    nginx_test && nginx_reload || true
    echo "FAIL: reload failed; previous file restored; backup retained at ${BACKUP_DIR}"
    return 1
  fi
  echo "admin_tls_legacy_redirect: PASS ${LEGACY_HOST} -> ${ORIGIN}"
}

# Re-renders the active HTTPS server from the current template (for example after a route
# limit changes), keeping the transition server. Backup, nginx -t and reload are verified;
# any failure restores the previous file. No certificate, DNS or environment change.
refresh_https() {
  tls_init
  acquire_lock || return 1
  if ! https_is_live; then
    echo "BLOCKER: ${MAIN_HOST} HTTPS is not active; nothing to refresh"
    return 1
  fi
  backup_tree
  activate_https || return 1
  echo "${PLANE}_tls_refresh: PASS ${MAIN_HOST}"
}

main() {
  local cmd="${1:-check}"
  case "$cmd" in
    check) check_dns ;;
    prepare) prepare_edge ;;
    issue) issue_cert ;;
    dev-issue) issue_development_origin ;;
    legacy-redirect) legacy_redirect ;;
    refresh) refresh_https ;;
    *)
      echo "usage: $0 {check|prepare|issue|dev-issue|legacy-redirect|refresh}" >&2
      return 1
      ;;
  esac
}

if [[ "${HAMSU_TLS_UNDER_TEST:-}" != "1" ]]; then
  main "$@"
fi
