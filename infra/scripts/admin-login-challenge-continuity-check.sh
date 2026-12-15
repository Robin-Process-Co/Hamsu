#!/usr/bin/env bash
# Network-level Admin login challenge continuity check (safe metadata only).
# Does not print passwords, TOTP codes, challenge ids, or cookie values.
set -euo pipefail

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
cd "$ROOT"

ADMIN_ORIGIN="${ADMIN_PANEL_ORIGIN:-}"
if [[ -z "$ADMIN_ORIGIN" ]]; then
  # shellcheck disable=SC1091
  set -a; source "$ROOT/.env" 2>/dev/null || true; set +a
  ADMIN_ORIGIN="${ADMIN_PANEL_ORIGIN:-https://admin.149-33-57-212.sslip.io}"
fi

USER_NAME="${ADMIN_BOOTSTRAP_USERNAME:-hamsuadmin}"
PASS_FILE="${ADMIN_BOOTSTRAP_PASSWORD_FILE:-}"
PASS="${ADMIN_BOOTSTRAP_PASSWORD:-}"
if [[ -z "$PASS" && -n "$PASS_FILE" && -f "$PASS_FILE" ]]; then
  PASS="$(tr -d '\r\n' <"$PASS_FILE")"
fi
if [[ -z "$PASS" ]]; then
  # Fall back to compose env without echoing.
  PASS="$(grep -E '^ADMIN_BOOTSTRAP_DEV_PASSWORD=' .env 2>/dev/null | head -1 | cut -d= -f2- || true)"
fi
if [[ -z "$PASS" ]]; then
  echo "FAIL: bootstrap password unavailable for continuity check (no secrets printed)"
  exit 2
fi

COOKIE_JAR="$(mktemp)"
HDR_PASS="$(mktemp)"
BODY_PASS="$(mktemp)"
BODY_TOTP_COOKIE="$(mktemp)"
BODY_TOTP_BODY="$(mktemp)"
HDR_TOTP_BODY="$(mktemp)"
trap 'rm -f "$COOKIE_JAR" "$HDR_PASS" "$BODY_PASS" "$BODY_TOTP_COOKIE" "$BODY_TOTP_BODY" "$HDR_TOTP_BODY"' EXIT

echo "admin_origin=$ADMIN_ORIGIN"
echo "deployed_revision=$(grep -E '^HAMSU_DEPLOYED_REVISION=' .env 2>/dev/null | cut -d= -f2- || echo unknown)"
echo "admin_replicas=$(docker compose -f docker-compose.dev.yml -f docker-compose.vault.yml ps -q admin-panel 2>/dev/null | wc -l | tr -d ' ')"

# 1) Password step — expect require_totp + Set-Cookie challenge + JSON challenge_id
HTTP_PASS="$(curl -sS -D "$HDR_PASS" -o "$BODY_PASS" -c "$COOKIE_JAR" -b "$COOKIE_JAR" \
  -X POST "$ADMIN_ORIGIN/api/auth/login" \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json' \
  --data-binary "{\"username\":\"$USER_NAME\",\"password\":\"$PASS\"}" \
  -w '%{http_code}' || true)"

SET_COOKIE_LINES="$(grep -i '^Set-Cookie:' "$HDR_PASS" || true)"
HAS_CHALLENGE_SET="$(echo "$SET_COOKIE_LINES" | grep -c 'hamsu_admin_login_challenge=' || true)"
HAS_SECURE="$(echo "$SET_COOKIE_LINES" | grep -ci 'hamsu_admin_login_challenge=.*Secure' || true)"
HAS_HTTPONLY="$(echo "$SET_COOKIE_LINES" | grep -ci 'hamsu_admin_login_challenge=.*HttpOnly' || true)"
HAS_SAMESITE="$(echo "$SET_COOKIE_LINES" | grep -ci 'hamsu_admin_login_challenge=.*SameSite=Lax' || true)"
HAS_PATH="$(echo "$SET_COOKIE_LINES" | grep -ci 'hamsu_admin_login_challenge=.*Path=/' || true)"
HAS_DOMAIN_ATTR="$(echo "$SET_COOKIE_LINES" | grep -ci 'hamsu_admin_login_challenge=.*Domain=' || true)"
REQUIRE_TOTP="$(python3 -c 'import json,sys; b=json.load(open(sys.argv[1])); print("1" if b.get("require_totp") else "0")' "$BODY_PASS" 2>/dev/null || echo 0)"
HAS_BODY_ID="$(python3 -c 'import json,sys; b=json.load(open(sys.argv[1])); print("1" if b.get("challenge_id") else "0")' "$BODY_PASS" 2>/dev/null || echo 0)"
CHALLENGE_ID="$(python3 -c 'import json,sys; b=json.load(open(sys.argv[1])); print(b.get("challenge_id") or "")' "$BODY_PASS" 2>/dev/null || true)"

echo "password_http=$HTTP_PASS"
echo "password_require_totp=$REQUIRE_TOTP"
echo "password_set_cookie_challenge_present=$HAS_CHALLENGE_SET"
echo "password_cookie_secure=$HAS_SECURE"
echo "password_cookie_httponly=$HAS_HTTPONLY"
echo "password_cookie_samesite_lax=$HAS_SAMESITE"
echo "password_cookie_path_root=$HAS_PATH"
echo "password_cookie_domain_attr=$HAS_DOMAIN_ATTR"
echo "password_json_challenge_id_present=$HAS_BODY_ID"

if [[ "$HTTP_PASS" != "200" || "$REQUIRE_TOTP" != "1" || "$HAS_BODY_ID" != "1" ]]; then
  echo "FAIL: password step did not issue require_totp + challenge_id"
  exit 1
fi

# Cookie jar presence (name only)
JAR_HAS_CHALLENGE="$(grep -c 'hamsu_admin_login_challenge' "$COOKIE_JAR" || true)"
echo "browser_jar_challenge_present=$JAR_HAS_CHALLENGE"

# 2) Invalid TOTP WITH cookie — must reach INVALID_TOTP (not CHALLENGE_REQUIRED)
HTTP_COOKIE="$(curl -sS -o "$BODY_TOTP_COOKIE" -b "$COOKIE_JAR" \
  -X POST "$ADMIN_ORIGIN/api/auth/login" \
  -H 'Content-Type: application/json' \
  --data-binary '{"totp":"000000"}' \
  -w '%{http_code}' || true)"
CODE_COOKIE="$(python3 -c 'import json,sys; b=json.load(open(sys.argv[1])); print(b.get("code") or "")' "$BODY_TOTP_COOKIE" 2>/dev/null || true)"
SRC_COOKIE="$(python3 -c 'import json,sys; b=json.load(open(sys.argv[1])); print(b.get("challenge_source") or "")' "$BODY_TOTP_COOKIE" 2>/dev/null || true)"
echo "totp_with_cookie_http=$HTTP_COOKIE"
echo "totp_with_cookie_code=$CODE_COOKIE"
echo "totp_with_cookie_challenge_source=$SRC_COOKIE"

# Re-issue challenge for body-only path (previous invalid TOTP does not consume)
COOKIE_JAR2="$(mktemp)"
BODY_PASS2="$(mktemp)"
trap 'rm -f "$COOKIE_JAR" "$HDR_PASS" "$BODY_PASS" "$BODY_TOTP_COOKIE" "$BODY_TOTP_BODY" "$HDR_TOTP_BODY" "$COOKIE_JAR2" "$BODY_PASS2"' EXIT
HTTP_PASS2="$(curl -sS -o "$BODY_PASS2" -c "$COOKIE_JAR2" \
  -X POST "$ADMIN_ORIGIN/api/auth/login" \
  -H 'Content-Type: application/json' \
  --data-binary "{\"username\":\"$USER_NAME\",\"password\":\"$PASS\"}" \
  -w '%{http_code}' || true)"
CHALLENGE_ID2="$(python3 -c 'import json,sys; b=json.load(open(sys.argv[1])); print(b.get("challenge_id") or "")' "$BODY_PASS2" 2>/dev/null || true)"

# 3) Invalid TOTP WITHOUT cookie, WITH body challenge_id — must reach INVALID_TOTP
HTTP_BODY="$(curl -sS -D "$HDR_TOTP_BODY" -o "$BODY_TOTP_BODY" \
  -X POST "$ADMIN_ORIGIN/api/auth/login" \
  -H 'Content-Type: application/json' \
  --data-binary "{\"totp\":\"000000\",\"challenge_id\":\"$CHALLENGE_ID2\"}" \
  -w '%{http_code}' || true)"
CODE_BODY="$(python3 -c 'import json,sys; b=json.load(open(sys.argv[1])); print(b.get("code") or "")' "$BODY_TOTP_BODY" 2>/dev/null || true)"
SRC_BODY="$(python3 -c 'import json,sys; b=json.load(open(sys.argv[1])); print(b.get("challenge_source") or "")' "$BODY_TOTP_BODY" 2>/dev/null || true)"
echo "totp_body_only_http=$HTTP_BODY"
echo "totp_body_only_code=$CODE_BODY"
echo "totp_body_only_challenge_source=$SRC_BODY"

# 4) Invalid TOTP with neither cookie nor body — CHALLENGE_REQUIRED
HTTP_NONE="$(curl -sS -o /tmp/hamsu-totp-none.json \
  -X POST "$ADMIN_ORIGIN/api/auth/login" \
  -H 'Content-Type: application/json' \
  --data-binary '{"totp":"000000"}' \
  -w '%{http_code}' || true)"
CODE_NONE="$(python3 -c 'import json; b=json.load(open("/tmp/hamsu-totp-none.json")); print(b.get("code") or "")' 2>/dev/null || true)"
SRC_NONE="$(python3 -c 'import json; b=json.load(open("/tmp/hamsu-totp-none.json")); print(b.get("challenge_source") or "")' 2>/dev/null || true)"
echo "totp_neither_http=$HTTP_NONE"
echo "totp_neither_code=$CODE_NONE"
echo "totp_neither_challenge_source=$SRC_NONE"

PASS_OK=1
if [[ "$CODE_COOKIE" != "INVALID_TOTP" && "$CODE_COOKIE" != "TOTP_REQUIRED" ]]; then
  echo "FAIL: cookie path did not reach TOTP validation (got $CODE_COOKIE)"
  PASS_OK=0
fi
if [[ "$CODE_BODY" != "INVALID_TOTP" && "$CODE_BODY" != "TOTP_REQUIRED" ]]; then
  echo "FAIL: body challenge_id path did not reach TOTP validation (got $CODE_BODY)"
  PASS_OK=0
fi
if [[ "$SRC_BODY" != "body" ]]; then
  echo "FAIL: expected challenge_source=body for body-only request (got $SRC_BODY)"
  PASS_OK=0
fi
if [[ "$CODE_NONE" != "CHALLENGE_REQUIRED" ]]; then
  echo "FAIL: neither path should be CHALLENGE_REQUIRED (got $CODE_NONE)"
  PASS_OK=0
fi

# Never print challenge ids
unset CHALLENGE_ID CHALLENGE_ID2 PASS

if [[ "$PASS_OK" -eq 1 ]]; then
  echo "RESULT=PASS"
  exit 0
fi
echo "RESULT=FAIL"
exit 1
