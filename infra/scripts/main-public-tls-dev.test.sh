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
  eval "$(declare -f certbot_renew | sed '1s/certbot_renew/certbot_renew_real/')"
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
      caa_issuewild_only)
        if [[ "$qtype" == "CAA" ]]; then printf 'OK\n0 issuewild "letsencrypt.org"\n'; return 0; fi
        ;;
      caa_http_ok)
        if [[ "$qtype" == "CAA" ]]; then printf 'OK\n0 issue "letsencrypt.org; validationmethods=http-01"\n'; return 0; fi
        ;;
      caa_dns_only)
        if [[ "$qtype" == "CAA" ]]; then printf 'OK\n0 issue "letsencrypt.org; validationmethods=dns-01"\n'; return 0; fi
        ;;
      caa_account)
        if [[ "$qtype" == "CAA" ]]; then printf 'OK\n0 issue "letsencrypt.org; accounturi=https://example.invalid/acme/acct/1"\n'; return 0; fi
        ;;
      caa_critical)
        if [[ "$qtype" == "CAA" ]]; then printf 'OK\n128 unknownprop "x"\n0 issue "letsencrypt.org"\n'; return 0; fi
        ;;
      no_aa)
        if [[ "$qtype" == "A" ]]; then printf 'NO_AA\n'; return 0; fi
        ;;
      referral)
        if [[ "$qtype" == "A" ]]; then printf 'REFERRAL\n'; return 0; fi
        ;;
      incomplete)
        if [[ "$qtype" == "A" ]]; then printf 'INCOMPLETE\n'; return 0; fi
        ;;
    esac
    case "$qtype" in
      A) printf 'OK\n149.33.57.212\n' ;;
      *) printf 'NODATA\n' ;;
    esac
  }
  caa_parent_exchange() {
    case "$DNS_MODE" in
      parent_deny)
        if [[ "$1" == "com" ]]; then printf 'OK\n0 issue "pki.example"\n'; return 0; fi
        ;;
      parent_allow)
        if [[ "$1" == "com" ]]; then printf 'OK\n0 issue "letsencrypt.org"\n'; return 0; fi
        ;;
      parent_fail)
        printf 'SERVFAIL\n'; return 0
        ;;
      caa_allow)
        # Must not be consulted when the name has its own CAA set.
        printf 'OK\n0 issue "pki.example"\n'; return 0
        ;;
    esac
    printf 'NODATA\n'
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
printf 'server { server_name app.149-33-57-212.sslip.io; ssl_certificate live; }\n' > "$WORK/var/nginx/hamsu/main-https.conf"
prepare_edge
if grep -q 'server_name app.149-33-57-212.sslip.io;' "$WORK/var/nginx/hamsu/main-https.conf" \
  && ! grep -q "Placeholder until" "$WORK/var/nginx/hamsu/main-https.conf"; then
  pass "prepare keeps the working sslip HTTPS server before the canonical certificate exists"
else
  fail "prepare keeps the working sslip HTTPS server before the canonical certificate exists"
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

classify_is() {
  local got
  got="$(classify_dns_message "$2" "$3" | head -n 1)"
  if [[ "$got" == "$1" ]]; then
    pass "$4"
  else
    fail "$4"
    printf 'got=%s\n' "$got"
  fi
}

classify_is NODATA "$(printf '%s\n' \
  ';; ->>HEADER<<- opcode: QUERY, status: NOERROR, id: 3' \
  ';; flags: qr aa rd; QUERY: 1, ANSWER: 0, AUTHORITY: 1, ADDITIONAL: 0' \
  'app-hamsu.com. 3600 IN SOA ns1.example. hostmaster.example. 1 7200 3600 1209600 3600')" A \
  "authoritative NODATA is distinct from a referral"

classify_is NO_AA "$(printf '%s\n' \
  ';; ->>HEADER<<- opcode: QUERY, status: NOERROR, id: 4' \
  ';; flags: qr rd ra; QUERY: 1, ANSWER: 1, AUTHORITY: 0, ADDITIONAL: 0' \
  'app-hamsu.com. 300 IN A 149.33.57.212')" A \
  "NOERROR without AA is not authoritative"

classify_is REFERRAL "$(printf '%s\n' \
  ';; ->>HEADER<<- opcode: QUERY, status: NOERROR, id: 5' \
  ';; flags: qr rd; QUERY: 1, ANSWER: 0, AUTHORITY: 1, ADDITIONAL: 0' \
  'com. 172800 IN NS a.gtld-servers.net.')" A \
  "referral response is not authoritative NODATA"

classify_is INCOMPLETE "$(printf '%s\n' \
  ';; ->>HEADER<<- opcode: QUERY, status: NOERROR, id: 6' \
  ';; flags: qr aa tc rd; QUERY: 1, ANSWER: 2, AUTHORITY: 0, ADDITIONAL: 0' \
  'app-hamsu.com. 300 IN A 149.33.57.212')" A \
  "incomplete authoritative answer is rejected"

assert_fail_check "NOERROR without AA fails the DNS check" no_aa
assert_fail_check "referral fails the DNS check" referral
assert_fail_check "incomplete authoritative answer fails the DNS check" incomplete

setup_tree caa_issuewild_only
check_out
if [[ "$CHECK_RC" -eq 0 && "$CHECK_OUT" == *"caa_nonwildcard=unrestricted"* && "$CHECK_OUT" != *"caa_nonwildcard=deny"* ]]; then
  pass "issuewild-only CAA does not reject the non-wildcard name"
else
  fail "issuewild-only CAA does not reject the non-wildcard name"
fi

setup_tree caa_http_ok
check_out
if [[ "$CHECK_RC" -eq 0 && "$CHECK_OUT" == *"caa_nonwildcard=allow"* ]]; then
  pass "CAA validationmethods permits HTTP-01"
else
  fail "CAA validationmethods permits HTTP-01"
fi

setup_tree caa_dns_only
check_out
if [[ "$CHECK_RC" -ne 0 && "$CHECK_OUT" == *"caa_nonwildcard=deny"* && "$CHECK_OUT" != *"caa_nonwildcard=allow"* ]]; then
  pass "CAA validationmethods without HTTP-01 prohibits issuance"
else
  fail "CAA validationmethods without HTTP-01 prohibits issuance"
fi

setup_tree caa_account
check_out
if [[ "$CHECK_RC" -ne 0 && "$CHECK_OUT" == *"caa_nonwildcard=unresolved"* && "$CHECK_OUT" != *"caa_nonwildcard=allow"* ]]; then
  pass "CAA accounturi is unresolved rather than confirmed"
else
  fail "CAA accounturi is unresolved rather than confirmed"
fi

setup_tree caa_critical
check_out
if [[ "$CHECK_RC" -ne 0 && "$CHECK_OUT" == *"caa_nonwildcard=unresolved"* ]]; then
  pass "unknown critical CAA property is unresolved"
else
  fail "unknown critical CAA property is unresolved"
fi

setup_tree all_ok
mkdir -p "$WORK/var/certbot/conf/live/app-hamsu.com"
printf 'cert\n' > "$WORK/var/certbot/conf/live/app-hamsu.com/fullchain.pem"
printf 'key\n' > "$WORK/var/certbot/conf/live/app-hamsu.com/privkey.pem"
printf 'MARKER-HEALTHY ssl_certificate server_name app-hamsu.com;\n' > "$WORK/var/nginx/hamsu/main-https.conf"
printf 'OTHER=keep\nPUBLIC_APP_URL=old\n' > "$WORK/.env"
nginx_reload() {
  RELOADS=$((RELOADS + 1))
  if [[ "$RELOADS" -eq 2 ]]; then
    return 1
  fi
  return 0
}
set +e
issue_out="$(issue_cert 2>&1)"
issue_rc=$?
set -e
if [[ "$issue_rc" -ne 0 ]] \
  && [[ "$issue_out" == *"nginx reload failed"* && "$issue_out" == *"backup retained"* ]] \
  && grep -q "MARKER-HEALTHY" "$WORK/var/nginx/hamsu/main-https.conf" \
  && [[ ! -f "$WORK/cron" ]] \
  && grep -q "PUBLIC_APP_URL=old" "$WORK/.env"; then
  pass "failed Nginx reload restores the previous HTTPS server"
else
  fail "failed Nginx reload restores the previous HTTPS server"
fi

setup_tree all_ok
mkdir -p "$WORK/var/certbot/conf/live/app-hamsu.com"
printf 'cert\n' > "$WORK/var/certbot/conf/live/app-hamsu.com/fullchain.pem"
printf 'key\n' > "$WORK/var/certbot/conf/live/app-hamsu.com/privkey.pem"
printf 'MARKER-HEALTHY ssl_certificate server_name app-hamsu.com;\n' > "$WORK/var/nginx/hamsu/main-https.conf"
printf 'OTHER=keep\nPUBLIC_APP_URL=old\n' > "$WORK/.env"
write_env_values() { printf 'PUBLIC_APP_URL=broken\n' > "$ENV_FILE"; return 1; }
set +e
issue_out="$(issue_cert 2>&1)"
issue_rc=$?
set -e
if [[ "$issue_rc" -ne 0 && "$issue_out" == *"RECOVERABLE:"* && "$issue_out" != *"main_tls_issue: PASS"* ]] \
  && grep -q "ssl_certificate" "$WORK/var/nginx/hamsu/main-https.conf" \
  && ! grep -q "MARKER-HEALTHY" "$WORK/var/nginx/hamsu/main-https.conf" \
  && grep -q "OTHER=keep" "$WORK/.env" \
  && grep -q "PUBLIC_APP_URL=old" "$WORK/.env" \
  && [[ ! -f "$WORK/cron" ]]; then
  pass "failed environment update keeps HTTPS and restores the environment"
else
  fail "failed environment update keeps HTTPS and restores the environment"
fi

setup_tree all_ok
mkdir -p "$WORK/var/certbot/conf/live/app-hamsu.com"
printf 'cert\n' > "$WORK/var/certbot/conf/live/app-hamsu.com/fullchain.pem"
printf 'key\n' > "$WORK/var/certbot/conf/live/app-hamsu.com/privkey.pem"
printf 'MARKER-HEALTHY ssl_certificate server_name app-hamsu.com;\n' > "$WORK/var/nginx/hamsu/main-https.conf"
printf 'OTHER=keep\nPUBLIC_APP_URL=old\n' > "$WORK/.env"
certbot_renew() { return 1; }
set +e
issue_out="$(issue_cert 2>&1)"
issue_rc=$?
set -e
if [[ "$issue_rc" -ne 0 && "$issue_out" == *"RECOVERABLE:"* ]] \
  && grep -q "ssl_certificate" "$WORK/var/nginx/hamsu/main-https.conf" \
  && grep -q "PUBLIC_APP_URL=old" "$WORK/.env" \
  && [[ ! -f "$WORK/cron" ]]; then
  pass "failed renewal dry-run keeps HTTPS and restores the environment"
else
  fail "failed renewal dry-run keeps HTTPS and restores the environment"
fi

setup_tree all_ok
mkdir -p "$WORK/var/certbot/conf/live/app-hamsu.com"
printf 'cert\n' > "$WORK/var/certbot/conf/live/app-hamsu.com/fullchain.pem"
printf 'key\n' > "$WORK/var/certbot/conf/live/app-hamsu.com/privkey.pem"
printf 'MARKER-HEALTHY ssl_certificate server_name app-hamsu.com;\n' > "$WORK/var/nginx/hamsu/main-https.conf"
printf 'OTHER=keep\nPUBLIC_APP_URL=old\n' > "$WORK/.env"
write_cron() { printf 'not-a-cron\n' > "$CRON_FILE"; return 1; }
set +e
issue_out="$(issue_cert 2>&1)"
issue_rc=$?
set -e
if [[ "$issue_rc" -ne 0 && "$issue_out" == *"RECOVERABLE:"* ]] \
  && grep -q "ssl_certificate" "$WORK/var/nginx/hamsu/main-https.conf" \
  && grep -q "PUBLIC_APP_URL=old" "$WORK/.env" \
  && [[ ! -f "$WORK/cron" ]]; then
  pass "failed cron installation keeps HTTPS and restores schedule state"
else
  fail "failed cron installation keeps HTTPS and restores schedule state"
fi

setup_tree all_ok
tls_init
# The Admin script passes the host variable through to certbot. Match that text literally.
# shellcheck disable=SC2016
admin_cert_arg='--cert-name "$ADMIN_HOST"'
docker() { printf '%s\n' "$*" > "$WORK/docker-args"; return 0; }
set +e
certbot_renew_real --dry-run >/dev/null 2>&1
renew_rc=$?
set -e
if [[ "$renew_rc" -eq 0 ]] \
  && grep -q -- "--cert-name app-hamsu.com" "$WORK/docker-args" \
  && grep -q "renew" "$WORK/docker-args" \
  && ! grep -q "admin.example" "$WORK/docker-args" \
  && [[ "$(cat "$WORK/var/certbot/conf/live/admin.example/fullchain.pem")" == "admin-cert" ]] \
  && grep -q 'flock -n 9' "$ROOT_DIR/infra/scripts/admin-public-tls-dev.sh" \
  && grep -F -q -- "$admin_cert_arg" "$ROOT_DIR/infra/scripts/admin-public-tls-dev.sh" \
  && ! grep -E '^[^#]*[[:space:]]renew([[:space:]]|$)' "$ROOT_DIR/infra/scripts/admin-public-tls-dev.sh"; then
  pass "main and Admin renewal commands stay on their own certificates"
else
  fail "main and Admin renewal commands stay on their own certificates"
fi

setup_tree all_ok
if grep -q 'X-Hamsu-Registration-Secure 1' "$ROOT_DIR/infra/nginx/main-https.conf.template" \
  && grep -q 'edge-auth-header.conf' "$ROOT_DIR/infra/nginx/main-https.conf.template" \
  && grep -q 'location /realms/' "$ROOT_DIR/infra/nginx/main-https.conf.template" \
  && grep -q 'location /api/' "$ROOT_DIR/infra/nginx/main-https.conf.template" \
  && grep -q 'ssl_reject_handshake on' "$ROOT_DIR/infra/nginx/edge.conf" \
  && grep -q 'location = /api/v1/auth/login/start { return 403; }' "$ROOT_DIR/infra/nginx/edge.conf" \
  && grep -q 'location = /api/v1/auth/login/start { return 403; }' "$ROOT_DIR/infra/nginx/main-http.conf.template"; then
  pass "working D-136 HTTPS authentication headers and public HTTP password rejection are retained"
else
  fail "working D-136 HTTPS authentication headers and public HTTP password rejection are retained"
fi

setup_tree all_ok
if grep -q 'dev-issue' "$ROOT_DIR/infra/scripts/main-public-tls-dev.sh" \
  && grep -q 'development issuance cannot target the canonical host' "$ROOT_DIR/infra/scripts/main-public-tls-dev.sh"; then
  pass "development origin issuance remains available and cannot target app-hamsu.com"
else
  fail "development origin issuance remains available and cannot target app-hamsu.com"
fi

setup_tree parent_deny
check_out
if [[ "$CHECK_RC" -ne 0 && "$CHECK_OUT" == *"caa_source=com"* && "$CHECK_OUT" == *"caa_nonwildcard=deny"* ]]; then
  pass "parent CAA that forbids Let's Encrypt is inherited and blocks issuance"
else
  fail "parent CAA that forbids Let's Encrypt is inherited and blocks issuance"
fi

setup_tree parent_allow
check_out
if [[ "$CHECK_RC" -eq 0 && "$CHECK_OUT" == *"caa_source=com"* && "$CHECK_OUT" == *"caa_nonwildcard=allow"* ]]; then
  pass "parent CAA that allows Let's Encrypt is inherited"
else
  fail "parent CAA that allows Let's Encrypt is inherited"
fi

setup_tree parent_fail
check_out
if [[ "$CHECK_RC" -ne 0 && "$CHECK_OUT" == *"parent CAA lookup SERVFAIL"* && "$CHECK_OUT" != *"caa_nonwildcard="* ]]; then
  pass "failed parent CAA lookup fails closed"
else
  fail "failed parent CAA lookup fails closed"
fi

setup_tree caa_allow
check_out
if [[ "$CHECK_RC" -eq 0 && "$CHECK_OUT" == *"caa_source=app-hamsu.com"* && "$CHECK_OUT" == *"caa_nonwildcard=allow"* ]]; then
  pass "own CAA set is used without climbing to the parent"
else
  fail "own CAA set is used without climbing to the parent"
fi

if grep -q '^FROM certbot/certbot:v5.12.1@sha256:413b8d8eecba42541b89c2e0fa9bcc858ac110447371a7f4fd79b789283344dc$' "$ROOT_DIR/infra/docker/certbot/Dockerfile" \
  && grep -q 'CERTBOT_IMAGE:-hamsu/certbot:5.12.1}' "$ROOT_DIR/infra/scripts/main-public-tls-dev.sh" \
  && ! grep -q 'docker pull' "$ROOT_DIR/infra/scripts/main-public-tls-dev.sh" \
  && ! grep -q 'certbot/certbot:v5.11.0' "$ROOT_DIR/infra/scripts/main-public-tls-dev.sh"; then
  pass "main certbot image is the hardened build of v5.12.1 pinned by digest"
else
  fail "main certbot image is the hardened build of v5.12.1 pinned by digest"
fi

printf 'results pass=%s fail=%s\n' "$PASS" "$FAIL"
[[ "$FAIL" -eq 0 ]]
