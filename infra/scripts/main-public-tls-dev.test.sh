#!/usr/bin/env bash
# Deterministic fixtures for infra/scripts/main-public-tls-dev.sh. No live DNS or certbot.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
PASS=0
FAIL=0

pass() { PASS=$((PASS + 1)); printf 'PASS %s\n' "$1"; }
fail() { FAIL=$((FAIL + 1)); printf 'FAIL %s\n' "$1"; }

setup_tree() {
  WORK="$(mktemp -d)"
  mkdir -p "$WORK/infra/nginx" "$WORK/var/nginx/hamsu" "$WORK/var/certbot/conf/live/admin.example" "$WORK/var/certbot/www"
  cp "$ROOT_DIR/infra/nginx/main-http.conf.template" "$WORK/infra/nginx/"
  cp "$ROOT_DIR/infra/nginx/main-https.conf.template" "$WORK/infra/nginx/"
  cp "$ROOT_DIR/infra/nginx/main-https-disabled.conf" "$WORK/infra/nginx/"
  cp "$ROOT_DIR/infra/nginx/edge.conf" "$WORK/infra/nginx/edge.conf"
  printf 'admin-cert\n' > "$WORK/var/certbot/conf/live/admin.example/fullchain.pem"
  cat > "$WORK/infra/nginx/main-public.env" <<'EOF'
MAIN_PUBLIC_HOST=app-hamsu.com
MAIN_PUBLIC_IPV4=149.33.57.212
EOF
  export HAMSU_ROOT="$WORK"
  export HAMSU_TLS_UNDER_TEST=1
  export HAMSU_CRON_FILE="$WORK/cron"
  export DNS_MODE="${1:-all_ok}"
  # shellcheck disable=SC1091
  source "$ROOT_DIR/infra/scripts/main-public-tls-dev.sh"
  public_ip() { printf '149.33.57.212\n'; }
  lookup_nameservers() { printf 'ns1.example\nns2.example\n'; }
  report_public_resolvers() { echo "main_tls_check: public_resolvers=fixture"; }
  dns_exchange() {
    local ns="$1" qtype="$2"
    case "$DNS_MODE" in
      ns2_down)
        if [[ "$ns" == "ns2.example" ]]; then printf 'TIMEOUT\n'; return 0; fi
        ;;
      ns2_wrong)
        if [[ "$ns" == "ns2.example" && "$qtype" == "A" ]]; then printf 'OK\n203.0.113.9\n'; return 0; fi
        ;;
      empty_a)
        if [[ "$qtype" == "A" ]]; then printf 'NODATA\n'; return 0; fi
        ;;
      conflict)
        if [[ "$qtype" == "A" && "$ns" == "ns1.example" ]]; then printf 'OK\n149.33.57.212\n'; return 0; fi
        if [[ "$qtype" == "A" && "$ns" == "ns2.example" ]]; then printf 'OK\n149.33.57.212\n203.0.113.9\n'; return 0; fi
        ;;
      aaaa_present)
        if [[ "$qtype" == "AAAA" ]]; then printf 'OK\n2001:db8::1\n'; return 0; fi
        ;;
      aaaa_fail)
        if [[ "$qtype" == "AAAA" ]]; then printf 'SERVFAIL\n'; return 0; fi
        ;;
      caa_fail)
        if [[ "$qtype" == "CAA" ]]; then printf 'REFUSED\n'; return 0; fi
        ;;
      caa_allow)
        if [[ "$qtype" == "CAA" ]]; then printf 'OK\n0 issue "letsencrypt.org"\n'; return 0; fi
        ;;
      caa_wild_only)
        if [[ "$qtype" == "CAA" ]]; then printf 'OK\n0 issue ";"\n0 issuewild "letsencrypt.org"\n'; return 0; fi
        ;;
    esac
    case "$qtype" in
      A) printf 'OK\n149.33.57.212\n' ;;
      *) printf 'NODATA\n' ;;
    esac
  }
  RELOADS=0
  PULLS=0
  ISSUES=0
  nginx_test() { return 0; }
  nginx_reload() { RELOADS=$((RELOADS + 1)); }
  image_pull() { PULLS=$((PULLS + 1)); return 0; }
  certbot_issue() { ISSUES=$((ISSUES + 1)); return 0; }
  certbot_renew() { return 0; }
}

check_out() {
  set +e
  CHECK_OUT="$(check_dns 2>&1)"
  CHECK_RC=$?
  set -e
}

assert_fail_check() {
  local name="$1"
  setup_tree "$2"
  check_out
  if [[ "$CHECK_RC" -ne 0 ]]; then pass "$name"; else fail "$name"; printf '%s\n' "$CHECK_OUT"; fi
}

setup_tree all_ok
check_out
if [[ "$CHECK_RC" -eq 0 && "$CHECK_OUT" == *"caa_nonwildcard=absent"* && "$CHECK_OUT" == *"PASS"* ]]; then
  pass "all authoritative servers correct"
else
  fail "all authoritative servers correct"
fi

assert_fail_check "one nameserver unavailable" ns2_down
assert_fail_check "one nameserver returns an incorrect address" ns2_wrong
assert_fail_check "empty authoritative A response" empty_a
assert_fail_check "conflicting IPv4 addresses" conflict
assert_fail_check "unexpected IPv6 records" aaaa_present

setup_tree aaaa_fail
check_out
if [[ "$CHECK_RC" -ne 0 && "$CHECK_OUT" == *"AAAA lookup SERVFAIL"* && "$CHECK_OUT" != *"AAAA=NODATA"* ]]; then
  pass "failed AAAA lookup is not treated as absence"
else
  fail "failed AAAA lookup is not treated as absence"
fi

setup_tree caa_fail
check_out
if [[ "$CHECK_RC" -ne 0 && "$CHECK_OUT" == *"CAA lookup REFUSED"* && "$CHECK_OUT" != *"caa_nonwildcard="* ]]; then
  pass "failed CAA lookup is not treated as absence"
else
  fail "failed CAA lookup is not treated as absence"
fi

setup_tree caa_allow
check_out
if [[ "$CHECK_RC" -eq 0 && "$CHECK_OUT" == *"caa_nonwildcard=allow"* ]]; then
  pass "CAA allowing normal issuance"
else
  fail "CAA allowing normal issuance"
fi

setup_tree caa_wild_only
check_out
if [[ "$CHECK_RC" -ne 0 && "$CHECK_OUT" == *"caa_nonwildcard=deny"* && "$CHECK_OUT" != *"caa_nonwildcard=allow"* ]]; then
  pass "CAA wildcard permission does not allow the non-wildcard name"
else
  fail "CAA wildcard permission does not allow the non-wildcard name"
fi

setup_tree all_ok
mkdir -p "$WORK/var/certbot/conf/live/app-hamsu.com"
printf 'cert\n' > "$WORK/var/certbot/conf/live/app-hamsu.com/fullchain.pem"
printf 'key\n' > "$WORK/var/certbot/conf/live/app-hamsu.com/privkey.pem"
printf 'server { server_name app-hamsu.com; ssl_certificate live; }\n' > "$WORK/var/nginx/hamsu/main-https.conf"
prepare_edge
prepare_edge
if grep -q "ssl_certificate" "$WORK/var/nginx/hamsu/main-https.conf" \
  && ! grep -q "Placeholder until" "$WORK/var/nginx/hamsu/main-https.conf"; then
  pass "existing healthy HTTPS survives repeated prepare"
else
  fail "existing healthy HTTPS survives repeated prepare"
fi

setup_tree all_ok
mkdir -p "$WORK/var/certbot/conf/live/app-hamsu.com"
printf 'cert\n' > "$WORK/var/certbot/conf/live/app-hamsu.com/fullchain.pem"
printf 'key\n' > "$WORK/var/certbot/conf/live/app-hamsu.com/privkey.pem"
printf 'MARKER-HEALTHY ssl_certificate server_name app-hamsu.com;\n' > "$WORK/var/nginx/hamsu/main-https.conf"
issue_cert
if grep -q "ssl_certificate " "$WORK/var/nginx/hamsu/main-https.conf" \
  && [[ "$ISSUES" -eq 1 && "$PULLS" -eq 1 ]] \
  && grep -q -- "--cert-name app-hamsu.com" "$WORK/cron" \
  && grep -q "nginx -t &&" "$WORK/cron" \
  && grep -q "flock -n" "$WORK/cron" \
  && [[ "$(cat "$WORK/var/certbot/conf/live/admin.example/fullchain.pem")" == "admin-cert" ]]; then
  pass "repeated issue keeps main renewal scoped away from Admin"
else
  fail "repeated issue keeps main renewal scoped away from Admin"
fi

setup_tree all_ok
mkdir -p "$WORK/var/certbot/conf/live/app-hamsu.com"
printf 'cert\n' > "$WORK/var/certbot/conf/live/app-hamsu.com/fullchain.pem"
printf 'key\n' > "$WORK/var/certbot/conf/live/app-hamsu.com/privkey.pem"
printf 'MARKER-HEALTHY ssl_certificate server_name app-hamsu.com;\n' > "$WORK/var/nginx/hamsu/main-https.conf"
certbot_issue() { ISSUES=$((ISSUES + 1)); return 1; }
set +e
issue_cert >/dev/null 2>&1
issue_rc=$?
set -e
if [[ "$issue_rc" -ne 0 && "$ISSUES" -eq 1 ]] \
  && grep -q "MARKER-HEALTHY" "$WORK/var/nginx/hamsu/main-https.conf"; then
  pass "certificate issuance failure preserves the working server"
else
  fail "certificate issuance failure preserves the working server"
fi

setup_tree all_ok
mkdir -p "$WORK/var/certbot/conf/live/app-hamsu.com"
printf 'cert\n' > "$WORK/var/certbot/conf/live/app-hamsu.com/fullchain.pem"
printf 'key\n' > "$WORK/var/certbot/conf/live/app-hamsu.com/privkey.pem"
printf 'MARKER-HEALTHY ssl_certificate server_name app-hamsu.com;\n' > "$WORK/var/nginx/hamsu/main-https.conf"
image_pull() { PULLS=$((PULLS + 1)); return 1; }
set +e
issue_cert >/dev/null 2>&1
issue_rc=$?
set -e
if [[ "$issue_rc" -ne 0 && "$PULLS" -eq 1 && "$ISSUES" -eq 0 ]] \
  && grep -q "MARKER-HEALTHY" "$WORK/var/nginx/hamsu/main-https.conf"; then
  pass "image retrieval failure preserves the working server"
else
  fail "image retrieval failure preserves the working server"
fi

setup_tree all_ok
printf 'BEFORE\n' > "$WORK/var/nginx/hamsu/main-https.conf"
nginx_test() { return 1; }
set +e
prepare_edge >/dev/null 2>&1
prep_rc=$?
set -e
if [[ "$prep_rc" -ne 0 && "$RELOADS" -eq 0 && "$(cat "$WORK/var/nginx/hamsu/main-https.conf")" == "BEFORE" ]]; then
  pass "nginx validation failure restores the previous configuration"
else
  fail "nginx validation failure restores the previous configuration"
  printf 'rc=%s reloads=%s file=%s\n' "$prep_rc" "$RELOADS" "$(cat "$WORK/var/nginx/hamsu/main-https.conf")"
fi

setup_tree all_ok
mkdir -p "$WORK/var/certbot/conf/live/app-hamsu.com"
printf 'cert\n' > "$WORK/var/certbot/conf/live/app-hamsu.com/fullchain.pem"
printf 'key\n' > "$WORK/var/certbot/conf/live/app-hamsu.com/privkey.pem"
printf 'MARKER-HEALTHY ssl_certificate server_name app-hamsu.com;\n' > "$WORK/var/nginx/hamsu/main-https.conf"
NGINX_CALLS=0
nginx_test() {
  NGINX_CALLS=$((NGINX_CALLS + 1))
  if [[ "$NGINX_CALLS" -eq 2 ]]; then
    return 1
  fi
  return 0
}
set +e
issue_cert >/dev/null 2>&1
issue_rc=$?
set -e
if [[ "$issue_rc" -ne 0 ]] && grep -q "MARKER-HEALTHY" "$WORK/var/nginx/hamsu/main-https.conf"; then
  pass "failed HTTPS activation restores the previous server"
else
  fail "failed HTTPS activation restores the previous server"
fi

setup_tree all_ok
printf 'UNTOUCHED\n' > "$WORK/var/nginx/hamsu/main-https.conf"
mkdir -p "$WORK/bin"
printf '#!/bin/sh\nexit 1\n' > "$WORK/bin/flock"
chmod +x "$WORK/bin/flock"
set +e
hash -r
PATH="$WORK/bin:$PATH" prepare_edge >/dev/null 2>&1
lock_rc=$?
hash -r
set -e
if [[ "$lock_rc" -ne 0 && "$(cat "$WORK/var/nginx/hamsu/main-https.conf")" == "UNTOUCHED" ]]; then
  pass "concurrent execution is refused"
else
  fail "concurrent execution is refused"
  printf 'rc=%s file=%s\n' "$lock_rc" "$(cat "$WORK/var/nginx/hamsu/main-https.conf")"
fi

printf 'results pass=%s fail=%s\n' "$PASS" "$FAIL"
[[ "$FAIL" -eq 0 ]]
