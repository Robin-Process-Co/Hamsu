#!/usr/bin/env bash
# Fixture tests for certbot-renewal.sh. No network, no Docker, no ACME requests:
# certbot, nginx and the served certificate are replaced by local stubs, and
# certificates are short-lived self-signed files made with openssl.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PASS=0
FAIL=0
pass() { PASS=$((PASS + 1)); echo "PASS $*"; }
fail() { FAIL=$((FAIL + 1)); echo "FAIL $*"; }

export HAMSU_TLS_UNDER_TEST=1
# shellcheck source=certbot-renewal.sh
source "$ROOT_DIR/infra/scripts/certbot-renewal.sh"
set +e

make_cert() {
  local name="$1" days="$2" dir="$WORK/var/certbot/conf/live/$1"
  mkdir -p "$dir"
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days "$days" \
    -subj "/CN=${name}" -keyout "$dir/privkey.pem" -out "$dir/cert.pem" >/dev/null 2>&1
}

setup() {
  WORK="$(mktemp -d)"
  mkdir -p "$WORK/infra/nginx" "$WORK/var/certbot/www"
  printf 'MAIN_PUBLIC_HOST=app-hamsu.com\nMAIN_PUBLIC_IPV4=149.33.57.212\n' > "$WORK/infra/nginx/main-public.env"
  printf 'ADMIN_PUBLIC_HOST=norvex407.site\nADMIN_PUBLIC_IPV4=149.33.57.212\n' > "$WORK/infra/nginx/admin-public.env"
  export HAMSU_ROOT="$WORK" HAMSU_RELOAD_SETTLE=0 HAMSU_CERT_LOCK_WAIT=1
  export HAMSU_CRON_FILE="$WORK/cron"
  renewal_init
  make_cert app-hamsu.com 90
  make_cert norvex407.site 90
  RENEW_MODE=noop RELOADS=0 TESTS=0 TEST_OK=1 RELOAD_OK=1 SERVE_STALE=0 CERTBOT_ARGS=""
  : > "$WORK/served-override"
}

# Stubs: certbot changes the certificate only in "renew" mode; the edge serves
# whatever is on disk unless told to keep serving the old one.
run_certbot_renew() {
  CERTBOT_ARGS="$*"
  case "$RENEW_MODE" in
    noop) return 0 ;;
    renew) make_cert "$1" 90; return 0 ;;
    fail) return 1 ;;
  esac
}
nginx_test() { TESTS=$((TESTS + 1)); [[ "$TEST_OK" -eq 1 ]]; }
nginx_reload() { [[ "$RELOAD_OK" -eq 1 ]] || return 1; RELOADS=$((RELOADS + 1)); }
served_fingerprint() {
  if [[ "$SERVE_STALE" -eq 1 ]]; then echo "STALE"; return 0; fi
  [[ -f "$WORK/var/certbot/conf/live/$1/cert.pem" ]] || return 1
  disk_fingerprint "$1"
}
served_chain_ok() { [[ "${CHAIN_OK:-1}" -eq 1 ]]; }
logger() { :; }

cleanup() { rm -rf "$WORK"; }

# The names follow the environment of the host.
setup
printf 'MAIN_PUBLIC_HOST=stage-main.example\n' > "$WORK/infra/nginx/main-public.stage.env"
printf 'ADMIN_PUBLIC_HOST=stage-admin.example\n' > "$WORK/infra/nginx/admin-public.stage.env"
echo stage > "$WORK/var/deploy-target"
renewal_init
if [[ "$(configured_names | paste -sd' ')" == "stage-admin.example stage-main.example" ]]; then pass "a stage host renews its own names"
else fail "a stage host renews its own names"; fi
echo production > "$WORK/var/deploy-target"
if renewal_init 2>/dev/null; then fail "an environment without approved names renews nothing"
else pass "an environment without approved names renews nothing"; fi
cleanup

# 1. No change: no reload, no nginx -t.
setup
renew_one app-hamsu.com >/dev/null; rc=$?
if [[ $rc -eq 0 && $RELOADS -eq 0 && $TESTS -eq 0 && ! -f "$WORK/var/certbot/app-hamsu.com.reload-pending" ]]; then
  pass "no renewal means no reload"
else fail "no renewal means no reload (rc=$rc reloads=$RELOADS)"; fi
cleanup

# 2. Renewal: nginx -t then one reload, served certificate verified, marker cleared.
setup
RENEW_MODE=renew
renew_one app-hamsu.com >/dev/null; rc=$?
if [[ $rc -eq 0 && $RELOADS -eq 1 && $TESTS -eq 1 && ! -f "$WORK/var/certbot/app-hamsu.com.reload-pending" ]]; then
  pass "real renewal reloads once after nginx -t"
else fail "real renewal reloads once after nginx -t (rc=$rc reloads=$RELOADS tests=$TESTS)"; fi
cleanup

# 3. Isolation: renewing one name passes only that cert-name and never touches the other.
setup
RENEW_MODE=renew
admin_before="$(disk_fingerprint norvex407.site)"
renew_one app-hamsu.com >/dev/null
if [[ "$CERTBOT_ARGS" == "app-hamsu.com" && "$(disk_fingerprint norvex407.site)" == "$admin_before" ]]; then
  pass "Main renewal is isolated from the Admin certificate"
else fail "Main renewal is isolated from the Admin certificate"; fi
main_before="$(disk_fingerprint app-hamsu.com)"
renew_one norvex407.site >/dev/null
if [[ "$CERTBOT_ARGS" == "norvex407.site" && "$(disk_fingerprint app-hamsu.com)" == "$main_before" ]]; then
  pass "Admin renewal is isolated from the Main certificate"
else fail "Admin renewal is isolated from the Main certificate"; fi
cleanup

# 4. Unapproved names are refused before certbot runs.
setup
CERTBOT_ARGS="untouched"
renew_one www.norvex407.site >/dev/null; rc=$?
renew_one 'app-hamsu.com;id' >/dev/null; rc2=$?
if [[ $rc -eq 2 && $rc2 -eq 2 && "$CERTBOT_ARGS" == "untouched" ]]; then
  pass "only approved certificate names are renewed"
else fail "only approved certificate names are renewed"; fi
cleanup

# 5. certbot failure keeps the valid certificate and does not reload.
setup
RENEW_MODE=fail
before="$(disk_fingerprint app-hamsu.com)"
renew_one app-hamsu.com >/dev/null; rc=$?
if [[ $rc -ne 0 && $RELOADS -eq 0 && "$(disk_fingerprint app-hamsu.com)" == "$before" \
  && -f "$WORK/var/certbot/app-hamsu.com.last-failure" ]]; then
  pass "renewal failure keeps the valid certificate and records the failure"
else fail "renewal failure keeps the valid certificate and records the failure"; fi
cleanup

# 6. Failed nginx -t blocks the reload and leaves it pending.
setup
RENEW_MODE=renew TEST_OK=0
renew_one app-hamsu.com >/dev/null; rc=$?
if [[ $rc -ne 0 && $RELOADS -eq 0 && -f "$WORK/var/certbot/app-hamsu.com.reload-pending" ]]; then
  pass "failed nginx -t blocks reload and keeps it pending"
else fail "failed nginx -t blocks reload and keeps it pending"; fi
# 7. Next run with no new renewal applies the pending reload.
RENEW_MODE=noop TEST_OK=1
renew_one app-hamsu.com >/dev/null; rc=$?
if [[ $rc -eq 0 && $RELOADS -eq 1 && ! -f "$WORK/var/certbot/app-hamsu.com.reload-pending" \
  && ! -f "$WORK/var/certbot/app-hamsu.com.last-failure" ]]; then
  pass "pending reload is recovered on the next run"
else fail "pending reload is recovered on the next run"; fi
cleanup

# 8. Reload failure and stale served certificate keep the reload pending.
setup
RENEW_MODE=renew RELOAD_OK=0
renew_one app-hamsu.com >/dev/null; rc=$?
ok1=$([[ $rc -ne 0 && -f "$WORK/var/certbot/app-hamsu.com.reload-pending" ]] && echo 1 || echo 0)
RELOAD_OK=1 SERVE_STALE=1 RENEW_MODE=noop
renew_one app-hamsu.com >/dev/null; rc=$?
ok2=$([[ $rc -ne 0 && -f "$WORK/var/certbot/app-hamsu.com.reload-pending" ]] && echo 1 || echo 0)
if [[ $ok1 -eq 1 && $ok2 -eq 1 ]]; then
  pass "failed reload or stale served certificate keeps the reload pending"
else fail "failed reload or stale served certificate keeps the reload pending"; fi
cleanup

# 9. Lock contention: skip with a retry exit code; certbot not run.
setup
CERTBOT_ARGS="untouched"
exec 8>"$WORK/var/certbot/operation.lock"
flock -n 8
( renew_one app-hamsu.com >/dev/null ); rc=$?
exec 8>&-
if [[ $rc -eq 75 && "$CERTBOT_ARGS" == "untouched" ]]; then
  pass "lock contention skips the run for the next schedule"
else fail "lock contention skips the run for the next schedule (rc=$rc)"; fi
cleanup

# 10. Expiry bands.
bands_ok=1
for pair in "45:OK" "29:WARN_30D" "13:WARN_14D" "6:WARN_7D" "2:CRITICAL_3D" "0:CRITICAL_3D" "-1:EXPIRED"; do
  [[ "$(expiry_level "${pair%%:*}")" == "${pair#*:}" ]] || bands_ok=0
done
if [[ $bands_ok -eq 1 ]]; then pass "expiry thresholds 30/14/7/3/expired"; else fail "expiry thresholds 30/14/7/3/expired"; fi

# 11. Monitor: healthy state, then each detected failure.
monitor_cron() {
  printf '17 3,15 * * * root /bin/bash /x/infra/scripts/certbot-renewal.sh renew app-hamsu.com 2>&1\n47 3,15 * * * root /bin/bash /x/infra/scripts/certbot-renewal.sh renew norvex407.site 2>&1\n' > "$WORK/cron"
}
setup; monitor_cron
out="$(monitor)"; rc=$?
if [[ $rc -eq 0 && "$out" == *"app-hamsu.com: days_left="[89][0-9]" level=OK served=match chain=ok"* \
  && "$out" == *"norvex407.site: days_left="[89][0-9]" level=OK served=match chain=ok"* ]]; then
  pass "monitor reports healthy certificates"
else fail "monitor reports healthy certificates (rc=$rc)"; printf "%s\n" "$out"; fi
make_cert norvex407.site 10
out="$(monitor)"; rc=$?
[[ $rc -ne 0 && "$out" == *"norvex407.site: days_left="[0-9]*" level=WARN_14D"* ]] && pass "monitor warns before expiry" || fail "monitor warns before expiry"
SERVE_STALE=1
out="$(monitor)"; [[ "$out" == *"served=MISMATCH"* ]] && pass "monitor detects served/disk mismatch" || fail "monitor detects served/disk mismatch"
SERVE_STALE=0 CHAIN_OK=0
out="$(monitor)"; [[ "$out" == *"chain=INVALID"* ]] && pass "monitor detects an invalid served chain" || fail "monitor detects an invalid served chain"
CHAIN_OK=1
rm -rf "$WORK/var/certbot/conf/live/app-hamsu.com"
out="$(monitor)"; [[ "$out" == *"app-hamsu.com: MISSING certificate on disk"* ]] && pass "monitor detects a missing certificate" || fail "monitor detects a missing certificate"
make_cert app-hamsu.com 90
printf '17 3,15 * * * root /bin/bash /x/certbot-renewal.sh renew app-hamsu.com 2>&1\n' > "$WORK/cron"
out="$(monitor)"; [[ "$out" == *"norvex407.site: renewal job MISSING"* && "$out" != *"app-hamsu.com: renewal job MISSING"* ]] \
  && pass "monitor detects a missing renewal job" || fail "monitor detects a missing renewal job"
monitor_cron
printf 'x\n' > "$WORK/var/certbot/app-hamsu.com.reload-pending"
printf '2026-12-20T00:00:00Z certbot renew failed; current certificate kept\n' > "$WORK/var/certbot/app-hamsu.com.last-failure"
out="$(monitor)"; [[ "$out" == *"reload pending"* && "$out" == *"last renewal failure"* ]] \
  && pass "monitor reports pending reloads and renewal failures" || fail "monitor reports pending reloads and renewal failures"
if ! grep -qiE 'BEGIN|PRIVATE' <<<"$out"; then pass "monitor output holds no key material"; else fail "monitor output holds no key material"; fi
cleanup

# 12. Static checks on the script itself.
script="$ROOT_DIR/infra/scripts/certbot-renewal.sh"
if ! grep -qE '^[^#]*docker\.sock' "$script" && ! grep -qE '^[^#]*--privileged' "$script" \
  && ! grep -qE '^[^#]*--force-renewal' "$script" && grep -q 'hamsu/certbot:5.12.1' "$script" \
  && ! grep -qE '^[^#]*(sendmail|mail -s|curl )' "$script"; then
  pass "certbot has no Docker socket or extra privileges, no forced renewal, no outbound notifier"
else fail "certbot has no Docker socket or extra privileges, no forced renewal, no outbound notifier"; fi

printf 'results pass=%s fail=%s\n' "$PASS" "$FAIL"
[[ "$FAIL" -eq 0 ]]
