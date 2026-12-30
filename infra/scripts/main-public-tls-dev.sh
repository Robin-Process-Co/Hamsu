#!/usr/bin/env bash
# HTTPS for the public names of this environment. compose-files.sh names the address file:
#   TLS_PROFILE=main  (default): infra/nginx/main-public.env, on a stage host main-public.stage.env (D-135)
#   TLS_PROFILE=admin           : the same for Admin (D-143), via admin-public-tls-dev.sh
# The file has either the address of the server or the name of the CDN in front of it. Behind a CDN the
# edge serves the networks of the CDN only and takes the client address from it.
# check: DNS only. prepare: edge files, no certbot. issue: certificate after DNS matches.
# ensure: nothing if the approved name has its certificate, server and settings; otherwise issue.
# settings: write the origin settings of the approved name to .env, nothing else (first start).
# refresh: re-render the HTTP and HTTPS servers from the templates, for the canonical name only.
# identity-session on|off|status: behind a CDN only, for both planes at once. While it is on the edge serves
# direct connections, and whoever comes through the CDN gets no page (OD-064).
# No other public name is ever rendered: retired and unknown names are refused by edge.conf.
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
  local here
  here="$(dirname "${BASH_SOURCE[0]}")"
  CONFIG_FILE="${HAMSU_PUBLIC_CONFIG:-$(HAMSU_ROOT="$ROOT" bash "$here/compose-files.sh" "$plane")}" || return 2
  if [[ ! -f "$CONFIG_FILE" ]]; then
    echo "BLOCKER: approved public address file missing"
    return 2
  fi
  local cfg_host cfg_ip requested
  cfg_host="$(awk -F= -v k="${prefix}_PUBLIC_HOST" '$1==k {print $2}' "$CONFIG_FILE")"
  cfg_ip="$(awk -F= -v k="${prefix}_PUBLIC_IPV4" '$1==k {print $2}' "$CONFIG_FILE")"
  CDN="$(awk -F= -v k="${prefix}_PUBLIC_CDN" '$1==k {print $2}' "$CONFIG_FILE")"
  if [[ -z "$cfg_host" || ( -z "$cfg_ip" && -z "$CDN" ) || ( -n "$cfg_ip" && -n "$CDN" ) ]]; then
    echo "BLOCKER: approved public address file is incomplete"
    return 2
  fi
  local requested_var="${prefix}_PUBLIC_HOST"
  requested="${!requested_var:-}"
  if [[ -n "$requested" && "$requested" != "$cfg_host" ]]; then
    echo "BLOCKER: ${prefix}_PUBLIC_HOST does not match the approved host"
    return 2
  fi
  PLANE="$plane"
  PLACEHOLDER="__${prefix}_PUBLIC_HOST__"
  MAIN_HOST="$cfg_host"
  APPROVED_IPV4="$cfg_ip"
  CDN_NETWORKS="$ROOT/infra/nginx/cdn-${CDN}.txt"
  if [[ -n "$CDN" ]]; then
    if ! [[ "$CDN" =~ ^[a-z]+$ ]] || ! cdn_networks >/dev/null; then
      echo "BLOCKER: the networks of the CDN are missing or not readable"
      return 2
    fi
  elif ! [[ "$APPROVED_IPV4" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; then
    echo "BLOCKER: approved IPv4 is not a dotted address"
    return 2
  fi
  ORIGIN="https://${MAIN_HOST}"
  # D-132: hardened local image built from infra/docker/certbot/Dockerfile, which pins
  # certbot v5.12.1 (latest upstream stable, 2026-12-17) by Docker Hub index digest.
  # Shared by the main and Admin profiles and by scheduled renewal.
  CERTBOT_IMAGE="${CERTBOT_IMAGE:-hamsu/certbot:5.12.1}"
  CERTBOT_CONTEXT="$ROOT/infra/docker/certbot"
  local compose_files
  compose_files="$(HAMSU_ROOT="$ROOT" bash "$here/compose-files.sh")" || return 2
  read -ra COMPOSE <<<"$compose_files"
  # Outside the directory that a rollback puts back.
  SESSION_FILE="$ROOT/var/nginx/identity-session"
  CERT_LIVE="$ROOT/var/certbot/conf/live/${MAIN_HOST}"
  HTTPS_CONF="$ROOT/var/nginx/hamsu/${plane}-https.conf"
  HTTP_CONF="$ROOT/var/nginx/hamsu/${plane}-http.conf"
  LOCK_FILE="$ROOT/var/certbot/operation.lock"
  CRON_FILE="${HAMSU_CRON_FILE:-/etc/cron.d/hamsu-certbot}"
  LEGACY_CRON_FILE="${HAMSU_LEGACY_CRON_FILE:-/etc/cron.d/hamsu-main-certbot}"
  ENV_FILE="$ROOT/.env"
  mkdir -p "$ROOT/var/nginx/hamsu" "$ROOT/var/certbot/www" "$ROOT/var/certbot/conf"
}

# The networks of the CDN, one per line. Fails if a line is not a network or none is left.
# With addresses as arguments: succeeds if each of them belongs to one of the networks.
cdn_networks() {
  python3 - "$CDN_NETWORKS" "$@" <<'PY'
import ipaddress, sys
try:
    lines = [line.split("#", 1)[0].strip() for line in open(sys.argv[1], encoding="utf-8")]
    networks = [ipaddress.IPv4Network(line) for line in lines if line]
    # A shorter prefix would let in far more than one provider.
    if not networks or any(n.prefixlen < 16 for n in networks):
        sys.exit(1)
    if not all(any(ipaddress.IPv4Address(a) in n for n in networks) for a in sys.argv[2:]):
        sys.exit(1)
except (OSError, ValueError):
    sys.exit(1)
if len(sys.argv) == 2:
    print("\n".join(map(str, networks)))
PY
}

public_ip() {
  curl -fsS --max-time 5 https://api.ipify.org
}

ns_query() {
  dig +time=3 +tries=1 +noall +comments +answer NS "$1" 2>&1
}

# The nameservers of the zone that holds the name. A name inside a zone has no NS records of its own, so
# an empty answer goes one level up. A failed lookup or a name that does not exist stops.
lookup_nameservers() {
  local name="$MAIN_HOST" raw rc status names
  while [[ "$name" == *.* ]]; do
    rc=0
    raw="$(ns_query "$name")" || rc=$?
    if [[ "$rc" -ne 0 ]]; then
      echo "BLOCKER: NS lookup of ${name} failed rc=${rc}" >&2
      return 1
    fi
    status="$(printf '%s\n' "$raw" | sed -n 's/.*status: \([A-Z0-9]*\).*/\1/p' | head -n 1)"
    if [[ "$status" != "NOERROR" ]]; then
      echo "BLOCKER: NS lookup of ${name} status=${status:-missing}" >&2
      return 1
    fi
    names="$(printf '%s\n' "$raw" | awk 'NF && $1 !~ /^;/ && $4 == "NS" { print $5 }' | sed 's/\.$//' | awk 'NF' | sort -u)"
    if [[ -n "$names" ]]; then
      printf '%s\n' "$names"
      return 0
    fi
    name="${name#*.}"
  done
  echo "BLOCKER: NS lookup returned no nameservers" >&2
  return 1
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

# Non-wildcard HTTP-01 decision for the approved name.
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
  if [[ -n "$CDN" ]]; then
    # The addresses of a CDN say nothing about this server. The certificate does: it is issued only if the
    # request for its test file reaches this server through the CDN.
    echo "main_tls_check: host=${MAIN_HOST} cdn=${CDN}"
  else
    observed="$(public_ip 2>/dev/null || true)"
    echo "main_tls_check: host=${MAIN_HOST} approved=${APPROVED_IPV4} server=${observed:-none}"
    if [[ -z "$observed" ]]; then
      echo "BLOCKER: could not read this server public IPv4"
      failed=1
    elif [[ "$observed" != "$APPROVED_IPV4" ]]; then
      echo "BLOCKER: this server ${observed} is not the approved address ${APPROVED_IPV4}"
      failed=1
    fi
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
    if [[ -n "$CDN" ]]; then
      # shellcheck disable=SC2086
      if ! cdn_networks $a_set; then
        echo "BLOCKER: authoritative A at ${ns} is not an address of ${CDN}"
        printf '%s\n' "$a_set"
        failed=1
      fi
    elif [[ "$a_set" != "$APPROVED_IPV4" ]]; then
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

# A working server of the canonical name is kept. A file that serves only another name is not.
main_https_active() {
  [[ -f "$HTTPS_CONF" ]] || return 1
  grep -q "server_name ${MAIN_HOST};" "$HTTPS_CONF" || return 1
  grep -q "ssl_certificate " "$HTTPS_CONF" || return 1
  grep -q "Placeholder until" "$HTTPS_CONF" && return 1
  grep -q "Placeholder when" "$HTTPS_CONF" && return 1
  grep -q "disabled until" "$HTTPS_CONF" && return 1
  return 0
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
  # Never without the rules of the CDN: what this run rendered of them stays if the backup has none.
  cp -a "$BACKUP_DIR/hamsu/." "$ROOT/var/nginx/hamsu/"
}

# edge.conf and the server templates include these two files if they exist. Written with every rendering,
# so that no public server of a host behind a CDN is ever rendered without them.
# "direct" while identity sessions run without the CDN, otherwise "cdn". Anything else in the file is an error.
session_mode() {
  [[ -e "$SESSION_FILE" ]] || { echo cdn; return 0; }
  [[ "$(cat "$SESSION_FILE")" == direct ]] && echo direct
}

render_source() {
  local dir="$ROOT/var/nginx/hamsu" networks mode
  if [[ -z "$CDN" ]]; then
    rm -f "$dir/cdn-source.conf" "$dir/cdn-only.conf"
    return 0
  fi
  networks="$(cdn_networks)" || return 1
  mode="$(session_mode)" || { echo "BLOCKER: ${SESSION_FILE} is not readable as a mode"; return 1; }
  {
    echo "# Rendered from infra/nginx/cdn-${CDN}.txt by main-public-tls-dev.sh."
    echo '# The CDN replaces X-Real-IP, also if the client sends one or several (measured 2026-12-27); it only'
    echo '# adds to X-Forwarded-For, which the client can start.'
    sed 's/.*/set_real_ip_from &;/' <<<"$networks"
    echo 'real_ip_header X-Real-IP;'
    echo '# The address of the connection, before X-Real-IP is applied.'
    echo 'geo $realip_remote_addr $outside_cdn {'
    echo '    default 1;'
    sed 's/.*/    & 0;/' <<<"$networks"
    echo '}'
    echo '# Replaces the storage rule of the application. An answer without one is stored by nobody. s-maxage'
    echo '# is for shared caches: a page kept there would outlive a release and name files that are gone.'
    echo 'map $upstream_http_cache_control $edge_cache_control {'
    echo '    default $upstream_http_cache_control;'
    echo '    "" "private, no-store";'
    echo '    "~*s-maxage" "private, no-store";'
    echo '}'
    echo '# The CDN stores a path that ends like a file whatever the answer says (measured 2026-12-27). Only the'
    echo '# public files of the applications have such a path; no page and no answer to one person does.'
    echo 'map $uri $not_a_public_file {'
    echo '    default 0;'
    echo '    "~^/(_next|brand|locales|marketing|resources)/" 0;'
    echo '    "~^/(favicon[^/]*|robots\.txt)$" 0;'
    echo '    "~\.[^/]*$" 1;'
    echo '}'
    if [[ "$mode" == direct ]]; then
      echo '# Identity session: nothing but the test file of a certificate goes through the CDN.'
      echo 'map "$outside_cdn $uri" $through_cdn {'
      echo '    default 1;'
      echo '    "~^1 " 0;'
      echo '    "~^0 /\.well-known/acme-challenge/" 0;'
      echo '}'
    fi
  } > "$dir/cdn-source.conf" || return 1
  {
    if [[ "$mode" == direct ]]; then
      echo 'if ($through_cdn) { return 503; }'
    else
      echo 'if ($outside_cdn) { return 444; }'
    fi
    echo 'if ($not_a_public_file) { return 404; }'
    echo 'proxy_hide_header Cache-Control;'
    echo 'add_header Cache-Control $edge_cache_control always;'
  } > "$dir/cdn-only.conf"
}

# The servers of one plane. Behind a CDN they name its rules without the star, so that nginx refuses to
# start or reload if that file is missing, instead of serving everybody.
render_servers() { # template
  local include='cdn-only*.conf'
  [[ -z "$CDN" ]] || include='cdn-only.conf'
  sed -e "s/${PLACEHOLDER}/${MAIN_HOST}/g" -e "s/cdn-only\*\.conf/${include}/" "$1"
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

render_http() {
  render_source || return 1
  render_servers "$ROOT/infra/nginx/${PLANE}-http.conf.template" > "$HTTP_CONF"
}

render_https() {
  render_source || return 1
  render_servers "$ROOT/infra/nginx/${PLANE}-https.conf.template" > "$HTTPS_CONF"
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

# The first certificate of a host: the edge cannot start before the applications behind it exist, so
# certbot answers on port 80 itself. Renewal uses the running edge, because it names the webroot.
certbot_issue_first() {
  docker run --rm -p 80:80 \
    -v "$ROOT/var/certbot/conf:/etc/letsencrypt" \
    "$CERTBOT_IMAGE" \
    certonly --standalone \
    --cert-name "$MAIN_HOST" \
    -d "$MAIN_HOST" \
    --agree-tos --register-unsafely-without-email --non-interactive \
    --keep-until-expiring
}

# 0: the host has an edge container, 1: it has none, 2: Docker did not say.
edge_exists() {
  local id
  id="$("${COMPOSE[@]}" ps -aq edge-proxy)" || return 2
  [[ -n "$id" ]]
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
      f="$(HAMSU_ROOT="$ROOT" bash "$(dirname "${BASH_SOURCE[0]}")/compose-files.sh" "$plane")" || return 1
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
  local edge=0
  edge_exists || edge=$?
  if [[ "$edge" -gt 1 ]]; then
    echo "FAIL: the state of the edge could not be read; nothing was changed"
    return 1
  fi
  backup_tree
  if [[ "$edge" -eq 1 ]]; then
    issue_first
    return
  fi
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

# No edge has run on this host. The files are tested when it starts, and `refresh` tests them again.
issue_first() {
  if ! certbot_issue_first; then
    echo "FAIL: certificate issuance failed; no edge runs on this host"
    return 1
  fi
  if ! render_http || ! render_https || ! write_env_values || ! write_cron; then
    echo "FAIL: the certificate exists, its settings are incomplete; run this again"
    return 1
  fi
  echo "${PLANE}_tls_issue: PASS ${ORIGIN} (first certificate; the renewal is not tried yet)"
}

# For a release, before it changes a service: a changed name gets its certificate, its servers and the
# origin settings that the services and the frontend build take from .env. The files of the previous
# name's certificate stay, but it is no longer served or renewed.
ensure_https() {
  tls_init
  local key=PUBLIC_APP_URL
  if [[ "$PLANE" == admin ]]; then key=ADMIN_PANEL_ORIGIN; fi
  if https_is_live && grep -qxF "${key}=${ORIGIN}" "$ENV_FILE" 2>/dev/null; then
    echo "${PLANE}_tls_ensure: already active ${MAIN_HOST}"
    return 0
  fi
  issue_cert
}

# Re-renders both servers of the canonical name from the current templates. This is also the step
# that drops a retired name from an earlier rendering. Backup, nginx -t and reload are verified;
# any failure restores the previous files. No certificate, DNS or environment change.
refresh_https() {
  tls_init
  acquire_lock || return 1
  if ! https_is_live; then
    echo "BLOCKER: ${MAIN_HOST} HTTPS is not active; nothing to refresh"
    return 1
  fi
  backup_tree
  render_http || return 1
  if ! activate_https; then
    if [[ -f "$BACKUP_DIR/hamsu/${HTTP_CONF##*/}" ]]; then
      cp -a "$BACKUP_DIR/hamsu/${HTTP_CONF##*/}" "$HTTP_CONF"
    else
      rm -f "$HTTP_CONF"
    fi
    return 1
  fi
  echo "${PLANE}_tls_refresh: PASS ${MAIN_HOST}"
  if [[ -n "$CDN" ]]; then echo "${PLANE}_tls_refresh: mode=$(session_mode)"; fi
}

# The rules of the CDN are one file for both planes, so one run changes both. A failure puts the earlier mode back.
identity_session() {
  tls_init
  if [[ -z "$CDN" ]]; then
    echo "BLOCKER: this host is not behind a CDN"
    return 1
  fi
  local before
  before="$(session_mode)" || { echo "BLOCKER: ${SESSION_FILE} is not readable as a mode"; return 1; }
  case "${1:-status}" in
    status) echo "identity_session: mode=${before}"; return 0 ;;
    on) acquire_lock || return 1; echo direct > "$SESSION_FILE" ;;
    off) acquire_lock || return 1; rm -f "$SESSION_FILE" ;;
    *) echo "usage: identity-session {on|off|status}" >&2; return 1 ;;
  esac
  if ! refresh_https; then
    if [[ "$before" == direct ]]; then echo direct > "$SESSION_FILE"; else rm -f "$SESSION_FILE"; fi
    if ! render_source; then echo "FAIL: the rules of mode=${before} were not written again"; fi
    echo "FAIL: the mode was not changed; mode=${before}"
    return 1
  fi
  echo "identity_session: PASS mode=$(session_mode)"
}

main() {
  local cmd="${1:-check}"
  case "$cmd" in
    check) check_dns ;;
    prepare) prepare_edge ;;
    issue) issue_cert ;;
    ensure) ensure_https ;;
    settings) tls_init && write_env_values && echo "${PLANE}_tls_settings: PASS ${ORIGIN}" ;;
    refresh) refresh_https ;;
    identity-session) identity_session "${2:-status}" ;;
    *)
      echo "usage: $0 {check|prepare|issue|ensure|settings|refresh|identity-session on|off|status}" >&2
      return 1
      ;;
  esac
}

if [[ "${HAMSU_TLS_UNDER_TEST:-}" != "1" ]]; then
  main "$@"
fi
