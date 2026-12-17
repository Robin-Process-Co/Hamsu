#!/usr/bin/env bash
# Development HTTPS for https://app-hamsu.com/ (D-135).
# check: DNS only. prepare: edge files, no certbot. issue: certificate after DNS matches.
# Does not change the Admin hostname, certificates, authentication, or containers.
# Does not print environment values or private keys.
set -euo pipefail

tls_init() {
  ROOT="${HAMSU_ROOT:-${ROOT:-/opt/hamsu}}"
  CONFIG_FILE="${HAMSU_PUBLIC_CONFIG:-$ROOT/infra/nginx/main-public.env}"
  if [[ ! -f "$CONFIG_FILE" ]]; then
    echo "BLOCKER: approved public address file missing"
    return 2
  fi
  local cfg_host cfg_ip
  cfg_host="$(awk -F= '$1=="MAIN_PUBLIC_HOST" {print $2}' "$CONFIG_FILE")"
  cfg_ip="$(awk -F= '$1=="MAIN_PUBLIC_IPV4" {print $2}' "$CONFIG_FILE")"
  if [[ -z "$cfg_host" || -z "$cfg_ip" ]]; then
    echo "BLOCKER: approved public address file is incomplete"
    return 2
  fi
  if [[ -n "${MAIN_PUBLIC_HOST:-}" && "${MAIN_PUBLIC_HOST}" != "$cfg_host" ]]; then
    echo "BLOCKER: MAIN_PUBLIC_HOST does not match the approved host"
    return 2
  fi
  MAIN_HOST="$cfg_host"
  APPROVED_IPV4="$cfg_ip"
  if ! [[ "$APPROVED_IPV4" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; then
    echo "BLOCKER: approved IPv4 is not a dotted address"
    return 2
  fi
  ORIGIN="https://${MAIN_HOST}"
  CERTBOT_IMAGE="${CERTBOT_IMAGE:-certbot/certbot:v5.11.0@sha256:4f127fb6dd85678252f90895a50ff724508d0623f159c8c846fb4203a012b430}"
  COMPOSE=(docker compose -f docker-compose.dev.yml -f docker-compose.vault.yml)
  CERT_LIVE="$ROOT/var/certbot/conf/live/${MAIN_HOST}"
  HTTPS_CONF="$ROOT/var/nginx/hamsu/main-https.conf"
  HTTP_CONF="$ROOT/var/nginx/hamsu/main-http.conf"
  LOCK_FILE="$ROOT/var/certbot/operation.lock"
  CRON_FILE="${HAMSU_CRON_FILE:-/etc/cron.d/hamsu-main-certbot}"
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

check_dns() {
  local failed=0 observed ns_list ns
  local a_set aaaa_set caa_set first_a="" first_caa="" caa_seen=0 decision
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
}

restore_nginx() {
  cp -a "$BACKUP_DIR/edge.conf" "$ROOT/infra/nginx/edge.conf"
  cp -a "$BACKUP_DIR/hamsu/." "$ROOT/var/nginx/hamsu/"
}

restore_env() {
  if [[ -f "$BACKUP_DIR/env" ]]; then
    cp -a "$BACKUP_DIR/env" "$ENV_FILE"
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
}

render_http() {
  sed "s/__MAIN_PUBLIC_HOST__/${MAIN_HOST}/g" "$ROOT/infra/nginx/main-http.conf.template" > "$HTTP_CONF"
}

render_https() {
  sed "s/__MAIN_PUBLIC_HOST__/${MAIN_HOST}/g" "$ROOT/infra/nginx/main-https.conf.template" > "$HTTPS_CONF"
}

install_https_stub() {
  cp "$ROOT/infra/nginx/main-https-disabled.conf" "$HTTPS_CONF"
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
    render_https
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
  if https_is_live; then
    apply_edge_files keep || return 1
  else
    apply_edge_files stub || return 1
  fi
  echo "main_tls_prepare: PASS backup=${BACKUP_DIR}"
}

image_pull() {
  docker pull "$CERTBOT_IMAGE" >/dev/null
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
  python3 - "$ENV_FILE" PUBLIC_APP_URL "$ORIGIN" PWA_ORIGIN "$ORIGIN" <<'PY'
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

write_cron() {
  local tmp dir
  dir="$(dirname "$CRON_FILE")"
  mkdir -p "$dir"
  tmp="${CRON_FILE}.tmp"
  cat > "$tmp" <<EOF
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
17 3 * * * root flock -n ${LOCK_FILE} bash -c 'cd ${ROOT} && docker run --rm -v ${ROOT}/var/certbot/www:/var/www/certbot -v ${ROOT}/var/certbot/conf:/etc/letsencrypt ${CERTBOT_IMAGE} renew --cert-name ${MAIN_HOST} --webroot -w /var/www/certbot --quiet && docker compose -f docker-compose.dev.yml -f docker-compose.vault.yml exec -T edge-proxy nginx -t && docker compose -f docker-compose.dev.yml -f docker-compose.vault.yml exec -T edge-proxy nginx -s reload'
EOF
  if [[ -f "$CRON_FILE" ]]; then
    chmod --reference="$CRON_FILE" "$tmp" 2>/dev/null || chmod 644 "$tmp"
  else
    chmod 644 "$tmp"
  fi
  mv -f "$tmp" "$CRON_FILE"
}

activate_https() {
  local previous="${BACKUP_DIR}/https-before-activate.conf"
  cp -a "$HTTPS_CONF" "$previous"
  render_https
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
  if https_is_live; then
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
  echo "main_tls_issue: PASS ${ORIGIN}"
  echo "NEXT: recreate identity-service with both Compose files so the new public URLs load. Do not recreate Admin."
}

main() {
  local cmd="${1:-check}"
  case "$cmd" in
    check) check_dns ;;
    prepare) prepare_edge ;;
    issue) issue_cert ;;
    *)
      echo "usage: $0 {check|prepare|issue}" >&2
      return 1
      ;;
  esac
}

if [[ "${HAMSU_TLS_UNDER_TEST:-}" != "1" ]]; then
  main "$@"
fi
