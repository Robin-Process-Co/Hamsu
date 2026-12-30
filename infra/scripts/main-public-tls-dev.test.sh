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
  cp "$ROOT_DIR/infra/nginx/admin-http.conf.template" "$WORK/infra/nginx/"
  cp "$ROOT_DIR/infra/nginx/admin-https.conf.template" "$WORK/infra/nginx/"
  cp "$ROOT_DIR/infra/nginx/admin-https-disabled.conf" "$WORK/infra/nginx/"
  cat > "$WORK/infra/nginx/admin-public.env" <<'EOF'
ADMIN_PUBLIC_HOST=norvex407.site
ADMIN_PUBLIC_IPV4=149.33.57.212
EOF
  printf 'admin-cert\n' > "$WORK/var/certbot/conf/live/admin.example/fullchain.pem"
  cat > "$WORK/infra/nginx/main-public.env" <<'EOF'
MAIN_PUBLIC_HOST=app-hamsu.com
MAIN_PUBLIC_IPV4=149.33.57.212
EOF
  export HAMSU_ROOT="$WORK"
  export HAMSU_TLS_UNDER_TEST=1
  export HAMSU_CRON_FILE="$WORK/cron"
  export HAMSU_LEGACY_CRON_FILE="$WORK/legacy-cron"
  unset TLS_PROFILE
  export DNS_MODE="${1:-all_ok}"
  # shellcheck disable=SC1091
  source "$ROOT_DIR/infra/scripts/main-public-tls-dev.sh"
  eval "$(declare -f certbot_renew | sed '1s/certbot_renew/certbot_renew_real/')"
  eval "$(declare -f lookup_nameservers | sed '1s/lookup_nameservers/lookup_nameservers_real/')"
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
  edge_exists() { return 0; }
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

# Only an empty answer goes up to the zone that holds the name.
nameservers_of() { # answer for the name itself: empty, SERVFAIL, NXDOMAIN or timeout
  setup_tree all_ok
  tls_init
  MAIN_HOST=fr.app-hamsu.com
  NS_CASE="$1"
  ns_query() {
    echo "$1" >> "$WORK/asked"
    if [[ "$1" == app-hamsu.com ]]; then
      printf ';; ->>HEADER<<- opcode: QUERY, status: NOERROR, id: 1\napp-hamsu.com. 300 IN NS ns2.example.\napp-hamsu.com. 300 IN NS ns1.example.\n'
    elif [[ "$NS_CASE" == timeout ]]; then return 9
    elif [[ "$NS_CASE" == empty ]]; then printf ';; ->>HEADER<<- opcode: QUERY, status: NOERROR, id: 1\n'
    else printf ';; ->>HEADER<<- opcode: QUERY, status: %s, id: 1\n' "$NS_CASE"; fi
  }
  NS_OUT="$(lookup_nameservers_real 2>/dev/null)" && NS_OUT="ok $(paste -sd, <<<"$NS_OUT")" || NS_OUT="stopped after $(paste -sd, "$WORK/asked")"
}
nameservers_of empty
if [[ "$NS_OUT" == "ok ns1.example,ns2.example" ]]; then pass "a name inside a zone uses the nameservers of the zone"
else fail "a name inside a zone uses the nameservers of the zone"; printf '%s\n' "$NS_OUT"; fi
for ns_case in SERVFAIL NXDOMAIN timeout; do
  nameservers_of "$ns_case"
  if [[ "$NS_OUT" == "stopped after fr.app-hamsu.com" ]]; then pass "a nameserver lookup with $ns_case does not go up"
  else fail "a nameserver lookup with $ns_case does not go up"; printf '%s\n' "$NS_OUT"; fi
done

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
if ! grep -q 'sslip' "$WORK/var/nginx/hamsu/main-https.conf" \
  && grep -q "Placeholder until" "$WORK/var/nginx/hamsu/main-https.conf"; then
  pass "prepare does not keep a server of a retired name"
else
  fail "prepare does not keep a server of a retired name"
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
  && grep -q -- "^17 3,15 \* \* \* root /bin/bash .*certbot-renewal.sh renew app-hamsu.com " "$WORK/cron" \
  && ! grep -q "admin" "$WORK/cron" \
  && ! grep -q "nginx -s reload" "$WORK/cron" \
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
  && grep -q 'flock -n 9' "$ROOT_DIR/infra/scripts/main-public-tls-dev.sh" \
  && grep -q '^export TLS_PROFILE=admin$' "$ROOT_DIR/infra/scripts/admin-public-tls-dev.sh" \
  && ! grep -E '^[^#]*(force-recreate|docker run|app-hamsu\.com)' "$ROOT_DIR/infra/scripts/admin-public-tls-dev.sh"; then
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
  && ! grep -qE 'proxy_pass|return 30' <(sed -n '/listen 80 default_server/,/^}/p' "$ROOT_DIR/infra/nginx/edge.conf") \
  && grep -q 'location = /api/v1/auth/login/start { return 403; }' "$ROOT_DIR/infra/nginx/main-http.conf.template"; then
  pass "working D-136 HTTPS authentication headers and public HTTP password rejection are retained"
else
  fail "working D-136 HTTPS authentication headers and public HTTP password rejection are retained"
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

# ---- Admin profile (norvex407.site) ----
admin_tree() {
  setup_tree "${1:-all_ok}"
  export TLS_PROFILE=admin
  mkdir -p "$WORK/var/certbot/conf/live/admin.149-33-57-212.sslip.io"
  printf 'legacy-admin-cert\n' > "$WORK/var/certbot/conf/live/admin.149-33-57-212.sslip.io/fullchain.pem"
  cat > "$WORK/var/nginx/hamsu/admin-https.conf" <<'EOF'
server {
    listen 443 ssl;
    server_name admin.149-33-57-212.sslip.io;
    ssl_certificate     /etc/letsencrypt/live/admin.149-33-57-212.sslip.io/fullchain.pem;
    location / { proxy_pass http://admin_panel; }
}
EOF
  printf 'MAIN-HTTPS-UNTOUCHED ssl_certificate server_name app-hamsu.com;\n' > "$WORK/var/nginx/hamsu/main-https.conf"
  mkdir -p "$WORK/var/certbot/conf/live/app-hamsu.com"
  printf 'main-cert\n' > "$WORK/var/certbot/conf/live/app-hamsu.com/fullchain.pem"
  printf 'PUBLIC_APP_URL=https://app-hamsu.com\nADMIN_PANEL_ORIGIN=https://admin.149-33-57-212.sslip.io\n' > "$WORK/.env"
  ISSUED_HOST=""
  certbot_issue() { ISSUES=$((ISSUES + 1)); ISSUED_HOST="$MAIN_HOST"; mkdir -p "$CERT_LIVE"; printf 'c\n' > "$CERT_LIVE/fullchain.pem"; printf 'k\n' > "$CERT_LIVE/privkey.pem"; }
}

admin_tree
check_out
if [[ "$CHECK_RC" -eq 0 && "$CHECK_OUT" == *"host=norvex407.site"* ]]; then
  pass "Admin profile checks the approved Admin hostname"
else
  fail "Admin profile checks the approved Admin hostname"
fi

admin_tree
prepare_edge >/dev/null
if grep -q "server_name norvex407.site;" "$WORK/var/nginx/hamsu/admin-http.conf" \
  && ! grep -rq "sslip" "$WORK/var/nginx/hamsu" \
  && grep -q 'return 403' "$WORK/var/nginx/hamsu/admin-http.conf" \
  && grep -q "MAIN-HTTPS-UNTOUCHED" "$WORK/var/nginx/hamsu/main-https.conf" \
  && [[ ! -f "$WORK/var/nginx/hamsu/main-http.conf" ]]; then
  pass "Admin prepare renders the canonical name only and leaves Main alone"
else
  fail "Admin prepare renders the canonical name only and leaves Main alone"
fi

admin_tree
issue_cert >/dev/null
if [[ "$ISSUED_HOST" == "norvex407.site" ]] \
  && grep -q "server_name norvex407.site;" "$WORK/var/nginx/hamsu/admin-https.conf" \
  && grep -q "X-Hamsu-Plane admin" "$WORK/var/nginx/hamsu/admin-https.conf" \
  && ! grep -rq "sslip" "$WORK/var/nginx/hamsu" \
  && [[ -s "$WORK/var/certbot/conf/live/admin.149-33-57-212.sslip.io/fullchain.pem" ]] \
  && grep -q "MAIN-HTTPS-UNTOUCHED" "$WORK/var/nginx/hamsu/main-https.conf" \
  && grep -qx "ADMIN_PANEL_ORIGIN=https://norvex407.site" "$WORK/.env" \
  && grep -qx "ADMIN_PUBLIC_HOST=norvex407.site" "$WORK/.env" \
  && grep -qx "ADMIN_COOKIE_SECURE=true" "$WORK/.env" \
  && grep -qx "PUBLIC_APP_URL=https://app-hamsu.com" "$WORK/.env" \
  && ! grep -q "ADMIN_MIDDLEWARE_ORIGIN" "$WORK/.env" \
  && [[ "$(cat "$WORK/var/certbot/conf/live/app-hamsu.com/fullchain.pem")" == "main-cert" ]] \
  && grep -q "^17 3,15 .*renew app-hamsu.com " "$WORK/cron" \
  && grep -q "^47 3,15 .*renew norvex407.site " "$WORK/cron" \
  && grep -q "^7 6 .* monitor " "$WORK/cron"; then
  pass "Admin issue activates norvex407.site only, keeps the retired certificate file, sets only Admin origins, and schedules both certificates"
else
  fail "Admin issue activates norvex407.site only, keeps the retired certificate file, sets only Admin origins, and schedules both certificates"
fi

admin_tree
printf 'old main-only job\n' > "$WORK/legacy-cron"
issue_cert >/dev/null
if [[ ! -f "$WORK/legacy-cron" ]] && [[ "$(grep -c 'certbot-renewal.sh renew' "$WORK/cron")" -eq 2 ]]; then
  pass "the earlier main-only cron is replaced so no schedule is duplicated"
else
  fail "the earlier main-only cron is replaced so no schedule is duplicated"
fi

admin_tree
issue_cert >/dev/null
printf 'server { server_name admin.149-33-57-212.sslip.io; ssl_certificate live; }\n' >> "$WORK/var/nginx/hamsu/admin-https.conf"
printf 'server { server_name admin.149-33-57-212.sslip.io; }\n' >> "$WORK/var/nginx/hamsu/admin-http.conf"
refresh_https >/dev/null
if grep -q "server_name norvex407.site;" "$WORK/var/nginx/hamsu/admin-https.conf" \
  && grep -q "server_name norvex407.site;" "$WORK/var/nginx/hamsu/admin-http.conf" \
  && ! grep -rq "sslip" "$WORK/var/nginx/hamsu" \
  && [[ -s "$WORK/var/certbot/conf/live/admin.149-33-57-212.sslip.io/fullchain.pem" ]]; then
  pass "refresh drops the retired Admin name over HTTP and HTTPS and keeps its certificate file"
else
  fail "refresh drops the retired Admin name over HTTP and HTTPS and keeps its certificate file"
fi

for retired in legacy-redirect dev-issue; do
  if (main "$retired") >/dev/null 2>&1; then
    fail "$retired is no longer a command"
  else
    pass "$retired is no longer a command"
  fi
done
unset TLS_PROFILE

refresh_tree() {
  setup_tree all_ok
  mkdir -p "$WORK/var/certbot/conf/live/app-hamsu.com"
  printf 'cert\n' > "$WORK/var/certbot/conf/live/app-hamsu.com/fullchain.pem"
  printf 'key\n' > "$WORK/var/certbot/conf/live/app-hamsu.com/privkey.pem"
  printf 'server { server_name app-hamsu.com; ssl_certificate old; } # OLD-RENDER\n' > "$WORK/var/nginx/hamsu/main-https.conf"
  printf 'server { server_name app.149-33-57-212.sslip.io; ssl_certificate live; } # TRANSITION\n' > "$WORK/var/nginx/hamsu/main-https-sslip.conf"
}

refresh_tree
# Not in $(...): the reload counter must be counted in this shell.
refresh_https > "$WORK/refresh.out" 2>&1 || true
refresh_out="$(cat "$WORK/refresh.out")"
conf="$WORK/var/nginx/hamsu/main-https.conf"
if [[ "$refresh_out" == *"main_tls_refresh: PASS app-hamsu.com"* && "$RELOADS" -eq 1 ]] \
  && ! grep -q 'OLD-RENDER' "$conf" && ! grep -q 'sslip' "$conf" \
  && grep -q 'server_name app-hamsu.com;' "$conf" \
  && grep -qF 'location ~ "^/api/v1/opportunities/[0-9a-fA-F-]{36}/documents$" {' "$conf" \
  && grep -q 'client_max_body_size 6m;' "$conf"; then
  pass "refresh re-renders the active HTTPS server from the template and ignores a kept transition file"
else
  fail "refresh re-renders the active HTTPS server from the template and ignores a kept transition file"
  printf '%s\n' "$refresh_out"
fi

refresh_tree
nginx_test() { return 1; }
set +e
refresh_https >/dev/null 2>&1; refresh_rc=$?
set -e
if [[ "$refresh_rc" -ne 0 && "$RELOADS" -eq 0 && ! -f "$WORK/var/nginx/hamsu/main-http.conf" ]] \
  && grep -q 'OLD-RENDER' "$WORK/var/nginx/hamsu/main-https.conf"; then
  pass "refresh rejected by nginx -t restores the previous server and does not reload"
else
  fail "refresh rejected by nginx -t restores the previous server and does not reload"
fi

setup_tree all_ok
printf 'UNTOUCHED\n' > "$WORK/var/nginx/hamsu/main-https.conf"
set +e
refresh_out="$(refresh_https 2>&1)"; refresh_rc=$?
set -e
if [[ "$refresh_rc" -ne 0 && "$refresh_out" == *"BLOCKER"* && "$(cat "$WORK/var/nginx/hamsu/main-https.conf")" == "UNTOUCHED" ]]; then
  pass "refresh without active HTTPS changes nothing"
else
  fail "refresh without active HTTPS changes nothing"
fi

# A release after the public name changed: the earlier name is live, the approved one is not.
moved_tree() {
  refresh_tree
  printf 'MAIN_PUBLIC_HOST=fr.app-hamsu.com\nMAIN_PUBLIC_IPV4=149.33.57.212\n' > "$WORK/infra/nginx/main-public.env"
  printf 'server { server_name app-hamsu.com; }\n' > "$WORK/var/nginx/hamsu/main-http.conf"
  printf 'KEEP=1\nPUBLIC_APP_URL=https://app-hamsu.com\n' > "$WORK/.env"
  printf '17 3,15 * * * root /bin/bash certbot-renewal.sh renew app-hamsu.com \n' > "$WORK/cron"
  certbot_issue() { ISSUES=$((ISSUES + 1)); mkdir -p "$CERT_LIVE"; printf 'c\n' > "$CERT_LIVE/fullchain.pem"; printf 'k\n' > "$CERT_LIVE/privkey.pem"; }
}
moved_tree
ensure_https >/dev/null
first="$ISSUES"
ensure_https > "$WORK/ensure.out"
if [[ "$first" -eq 1 && "$ISSUES" -eq 1 ]] && grep -q 'already active fr.app-hamsu.com' "$WORK/ensure.out" \
  && grep -q 'server_name fr.app-hamsu.com;' "$WORK/var/nginx/hamsu/main-https.conf" \
  && ! grep -qE 'server_name app-hamsu\.com;' "$WORK/var/nginx/hamsu/main-https.conf" "$WORK/var/nginx/hamsu/main-http.conf" \
  && grep -qx 'PUBLIC_APP_URL=https://fr.app-hamsu.com' "$WORK/.env" && grep -qx 'KEEP=1' "$WORK/.env" \
  && grep -qx 'OIDC_REDIRECT_URI=https://fr.app-hamsu.com/api/v1/auth/oidc/callback' "$WORK/.env" \
  && grep -q 'renew fr.app-hamsu.com ' "$WORK/cron" && ! grep -q 'renew app-hamsu.com ' "$WORK/cron" \
  && [[ -s "$WORK/var/certbot/conf/live/app-hamsu.com/fullchain.pem" ]]; then
  pass "ensure moves to a changed name once, keeps the old certificate file and stops its renewal"
else
  fail "ensure moves to a changed name once, keeps the old certificate file and stops its renewal"
fi
moved_tree
sed -i 's/^PUBLIC_APP_URL=.*/PUBLIC_APP_URL=https:\/\/fr.app-hamsu.com/' "$WORK/.env"
DNS_MODE=ns2_wrong
if (ensure_https) >/dev/null 2>&1; then rc=0; else rc=1; fi
if [[ "$rc" -eq 1 ]] && grep -q 'OLD-RENDER' "$WORK/var/nginx/hamsu/main-https.conf"; then
  pass "ensure changes nothing while the name does not point at this server"
else
  fail "ensure changes nothing while the name does not point at this server"
fi
# ---- A host behind a CDN (stage) ----
cdn_tree() {
  refresh_tree
  mkdir -p "$WORK/var"
  echo stage > "$WORK/var/deploy-target"
  cp "$ROOT_DIR"/infra/nginx/*-public.stage.env "$ROOT_DIR"/infra/nginx/cdn-*.txt "$WORK/infra/nginx/"
  rm -rf "$WORK/var/certbot/conf/live/app-hamsu.com" "$WORK/var/nginx/hamsu/"*
  nginx_dir="$WORK/var/nginx/hamsu"
  printf 'KEEP=1\n' > "$WORK/.env"
  CDN_ANSWER="${1:-185.143.233.235}"
  dns_exchange() { if [[ "$2" == A ]]; then printf 'OK\n'; printf '%s\n' $CDN_ANSWER; else printf 'NODATA\n'; fi; }
  public_ip() { echo "asked" >> "$WORK/asked-ip"; printf '203.0.113.9\n'; }
}
cdn_tree "185.143.233.235 185.143.234.235"
check_out
if [[ "$CHECK_RC" -eq 0 && "$CHECK_OUT" == *"host=app-hamsu.com cdn=arvancloud"* && ! -e "$WORK/asked-ip" ]]; then
  pass "behind a CDN every authoritative address may be one of the CDN"
else
  fail "behind a CDN every authoritative address may be one of the CDN"; printf '%s\n' "$CHECK_OUT"
fi
cdn_tree "185.143.233.235 203.0.113.9"
check_out
if [[ "$CHECK_RC" -ne 0 && "$CHECK_OUT" == *"is not an address of arvancloud"* ]]; then
  pass "an address outside the CDN stops the check"
else
  fail "an address outside the CDN stops the check"; printf '%s\n' "$CHECK_OUT"
fi
for broken in "" "0.0.0.0/0" "not-a-network" "185.143.232.1/22"; do
  cdn_tree
  printf '# none\n%s\n' "$broken" > "$WORK/infra/nginx/cdn-arvancloud.txt"
  check_out
  if [[ "$CHECK_RC" -ne 0 && "$CHECK_OUT" == *"networks of the CDN"* ]]; then pass "refused as networks of the CDN: [$broken]"
  else fail "refused as networks of the CDN: [$broken]"; fi
done
cdn_tree
printf 'MAIN_PUBLIC_IPV4=149.33.57.212\n' >> "$WORK/infra/nginx/main-public.stage.env"
check_out
if [[ "$CHECK_RC" -ne 0 && "$CHECK_OUT" == *"address file is incomplete"* ]]; then pass "an address file names a server or a CDN, not both"
else fail "an address file names a server or a CDN, not both"; fi

# The first certificate of a host: no edge runs, so nothing is tested or reloaded, and nothing is served
# without the rules of the CDN once it starts.
cdn_tree
edge_exists() { return 1; }
certbot_issue_first() { ISSUES=$((ISSUES + 1)); mkdir -p "$CERT_LIVE"; printf 'c\n' > "$CERT_LIVE/fullchain.pem"; printf 'k\n' > "$CERT_LIVE/privkey.pem"; }
certbot_issue() { echo webroot >> "$WORK/webroot-used"; return 1; }
nginx_test() { echo test >> "$WORK/edge-used"; return 1; }
ensure_https > "$WORK/first.out" 2>&1 || true
ensure_https >> "$WORK/first.out" 2>&1 || true
if [[ "$ISSUES" -eq 1 && "$RELOADS" -eq 0 && ! -e "$WORK/webroot-used" && ! -e "$WORK/edge-used" ]] \
  && grep -q 'already active app-hamsu.com' "$WORK/first.out" \
  && grep -q 'server_name app-hamsu.com;' "$nginx_dir/main-https.conf" && [[ "$(grep -hc 'include /etc/nginx/hamsu/cdn-only.conf;' "$nginx_dir/main-http.conf" "$nginx_dir/main-https.conf" | paste -sd' ')" == "1 1" ]] \
  && grep -qx 'set_real_ip_from 185.143.232.0/22;' "$nginx_dir/cdn-source.conf" && grep -q 'return 444' "$nginx_dir/cdn-only.conf" \
  && grep -qx 'PUBLIC_APP_URL=https://app-hamsu.com' "$WORK/.env" && grep -qx 'KEEP=1' "$WORK/.env" \
  && grep -q 'renew app-hamsu.com ' "$WORK/cron" && ! grep -q 'fr\.' "$WORK/cron"; then
  pass "a host without an edge gets its first certificate and files once"
else
  fail "a host without an edge gets its first certificate and files once"; cat "$WORK/first.out"
fi
cdn_tree
edge_exists() { return 2; }
certbot_issue_first() { ISSUES=$((ISSUES + 1)); }
if (issue_cert) >/dev/null 2>&1; then rc=0; else rc=1; fi
if [[ "$rc" -eq 1 && ! -e "$nginx_dir/main-http.conf" && "$(cat "$WORK/.env")" == "KEEP=1" ]]; then
  pass "an unknown state of the edge changes nothing"
else
  fail "an unknown state of the edge changes nothing"
fi
cdn_tree
main settings >/dev/null
if grep -qx 'KEYCLOAK_ISSUER=https://app-hamsu.com/realms/hamsu-main' "$WORK/.env" && [[ -z "$(ls "$nginx_dir")" && "$ISSUES" -eq 0 ]]; then
  pass "settings writes the origin settings and nothing else"
else
  fail "settings writes the origin settings and nothing else"
fi
# Identity session: only behind a CDN, and a failed change leaves the earlier mode.
cdn_tree
mkdir -p "$WORK/var/certbot/conf/live/app-hamsu.com"
for f in fullchain privkey; do printf 'x\n' > "$WORK/var/certbot/conf/live/app-hamsu.com/$f.pem"; done
printf 'server_name app-hamsu.com; ssl_certificate x;\n' > "$nginx_dir/main-https.conf"
nginx_test() { return 0; }
nginx_reload() { return 0; }
before="$(identity_session status)"
identity_session on > "$WORK/session.out" 2>&1 || true
if [[ "$before" == "identity_session: mode=cdn" ]] && grep -qx 'identity_session: PASS mode=direct' "$WORK/session.out" \
  && grep -qF 'if ($through_cdn) { return 503; }' "$nginx_dir/cdn-only.conf" && ! grep -q 444 "$nginx_dir/cdn-only.conf"; then
  pass "an identity session opens the direct way and closes the CDN"
else
  fail "an identity session opens the direct way and closes the CDN"; cat "$WORK/session.out"
fi
nginx_test() { return 1; }
if (identity_session off) >/dev/null 2>&1; then rc=0; else rc=1; fi
if [[ "$rc" -eq 1 && "$(identity_session status)" == "identity_session: mode=direct" ]] && grep -q 'through_cdn' "$nginx_dir/cdn-only.conf"; then
  pass "a mode that nginx refuses is not kept"
else
  fail "a mode that nginx refuses is not kept"
fi
printf 'other\n' > "$WORK/var/nginx/identity-session"
if (identity_session status) >/dev/null 2>&1 || (refresh_https) >/dev/null 2>&1; then fail "an unknown mode stops"; else pass "an unknown mode stops"; fi
rm -f "$WORK/var/nginx/identity-session"

# A development host never keeps rules of a CDN.
refresh_tree
printf 'x\n' > "$WORK/var/nginx/hamsu/cdn-source.conf"; printf 'x\n' > "$WORK/var/nginx/hamsu/cdn-only.conf"
refresh_https >/dev/null
if ! ls "$WORK"/var/nginx/hamsu/cdn-* >/dev/null 2>&1; then pass "a host without a CDN has no rules of one"
else fail "a host without a CDN has no rules of one"; fi

# The workflow names must be ready before images are built (the frontend takes its origin at build time).
workflow="$ROOT_DIR/.github/workflows/deploy-vps.yml"
order="$(grep -nE '(main|admin)-public-tls-dev.sh (check|ensure)|COMPOSE build "\$service"|# hold:begin' "$workflow" | sed -E 's/^[0-9]+: *//; s/ <.*//' | paste -sd'|')"
if [[ "$order" == 'bash infra/scripts/main-public-tls-dev.sh check|bash infra/scripts/admin-public-tls-dev.sh check|bash infra/scripts/main-public-tls-dev.sh ensure|bash infra/scripts/admin-public-tls-dev.sh ensure|$COMPOSE build "$service"|# hold:begin' ]]; then
  pass "a release checks both names, then settles both, before it builds or changes a service"
else
  fail "a release checks both names, then settles both, before it builds or changes a service"; printf '%s\n' "$order"
fi

# The video check: the provider's own limits, then the gateway, then the edge, each longer than the last.
client="$ROOT_DIR/services/identity-service/src/kyc/finnotech-kyc.client.ts"
provider_ms=$(sed -nE 's/^const (JSON|UPLOAD)_TIMEOUT_MS = ([0-9_]+);$/\2/p' "$client" | tr -d _ | awk '{n++; s+=$1} END{print (n==2 ? s : 0)}')
gateway_ms=$(awk '/^  - name: /{f=($3=="identity-visual-kyc")} f&&/^    read_timeout: /{print $2}' "$ROOT_DIR/infra/kong/kong.yml")
edge_s=$(awk '/location = \/api\/v1\/auth\/verification\/iranian\/visual-kyc \{/{f=1} f&&/proxy_read_timeout/{gsub(/[s;]/,"",$2); print $2} f&&/^    }/{f=0}' "$ROOT_DIR/infra/nginx/main-https.conf.template")
if (( ${provider_ms:-0} > 0 && ${gateway_ms:-0} > ${provider_ms:-0} && ${edge_s:-0} * 1000 > ${gateway_ms:-0} )); then
  pass "the edge and the gateway outwait the provider on the video route"
else
  fail "video route limits: provider ${provider_ms:-none} ms, gateway ${gateway_ms:-none} ms, edge ${edge_s:-none} s"
fi

# D-156: only the two document upload locations are raised; nothing raises the limit globally.
tmpl="$ROOT_DIR/infra/nginx/main-https.conf.template"
if [[ "$(grep -c 'client_max_body_size' "$tmpl")" -eq 3 ]] \
  && [[ "$(grep -c 'client_max_body_size 12m;' "$tmpl")" -eq 2 ]] \
  && awk 'index($0, "location ~ ^/api/v1/auth/verification/(non-iranian/passport/image|company/foreign/files/[a-z-]+)$ {"){f=1} f&&/client_max_body_size 12m;/{ok=1} f&&/^    }/{f=0} END{exit !ok}' "$tmpl" \
  && awk 'index($0, "location ~ \"^/api/v1/opportunities/[0-9a-fA-F-]{36}/documents$\" {"){f=1} f&&/client_max_body_size 12m;/{ok=1} f&&/^    }/{f=0} END{exit !ok}' "$tmpl" \
  && awk '/location \/api\/ \{/{f=1} f&&/client_max_body_size/{bad=1} f&&/^    }/{f=0} END{exit bad}' "$tmpl" \
  && ! grep -rq 'client_max_body_size' "$ROOT_DIR/infra/nginx/edge.conf" "$ROOT_DIR/infra/nginx/main-http.conf.template"; then
  pass "only the document upload routes carry 12m; /api/ and the HTTP server keep the default"
else
  fail "only the document upload routes carry 12m; /api/ and the HTTP server keep the default"
fi

printf 'results pass=%s fail=%s\n' "$PASS" "$FAIL"
[[ "$FAIL" -eq 0 ]]
