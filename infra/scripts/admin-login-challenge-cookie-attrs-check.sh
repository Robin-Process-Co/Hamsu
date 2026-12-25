#!/usr/bin/env bash
# Prove challenge GET with continuity header re-issues Set-Cookie attributes,
# and cookie-bearing TOTP POST reaches validation (safe metadata only).
set -euo pipefail
ROOT="${HAMSU_ROOT:-/opt/hamsu}"
cd "$ROOT"
COMPOSE="docker compose -f docker-compose.dev.yml -f docker-compose.vault.yml"
set -a; source "$ROOT/.env" 2>/dev/null || true; set +a
ADMIN_ORIGIN="${ADMIN_PANEL_ORIGIN:-https://norvex407.site}"

ID="$($COMPOSE exec -T admin-panel node <<'NODE'
const { createHash, createCipheriv, randomBytes, randomUUID } = require("crypto");
const { Client } = require("pg");
function keyBytes() {
  return createHash("sha256").update(process.env.ADMIN_SESSION_SECRET || "dev-admin-session-secret-change-me").digest();
}
function seal(p) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", keyBytes(), iv);
  const enc = Buffer.concat([c.update(p, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString("base64url");
}
(async () => {
  const id = randomUUID();
  const client = new Client({ connectionString: require("fs").readFileSync(process.env.ADMIN_DB_URL_FILE, "utf8").trim() });
  await client.connect();
  await client.query(
    `INSERT INTO admin_login_challenge (
      challenge_id, username, password_ciphertext, keycloak_user_id, created_at, expires_at
    ) VALUES ($1,$2,$3,null,NOW(),$4)`,
    [id, "fixture-cookie", seal("x"), new Date(Date.now() + 300000).toISOString()],
  );
  await client.end();
  process.stdout.write(id);
})().catch(() => process.exit(1));
NODE
)"

HDR="$(mktemp)"; BODY="$(mktemp)"
trap 'rm -f "$HDR" "$BODY"' EXIT

curl -sS -D "$HDR" -o "$BODY" -X GET "$ADMIN_ORIGIN/api/auth/challenge" \
  -H "X-Hamsu-Login-Challenge: $ID" >/dev/null

ACTIVE="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("active"))' "$BODY")"
SRC="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("challenge_source"))' "$BODY")"
HAS_BODY_ID="$(python3 -c 'import json,sys; print(1 if json.load(open(sys.argv[1])).get("challenge_id") else 0)' "$BODY")"
HAS_SET="$(grep -ci 'Set-Cookie:.*hamsu_admin_login_challenge=' "$HDR" || true)"
SECURE="$(grep -ci 'Set-Cookie:.*hamsu_admin_login_challenge=.*Secure' "$HDR" || true)"
HTTPONLY="$(grep -ci 'Set-Cookie:.*hamsu_admin_login_challenge=.*HttpOnly' "$HDR" || true)"
SAMESITE="$(grep -ci 'Set-Cookie:.*hamsu_admin_login_challenge=.*SameSite=Lax' "$HDR" || true)"
PATHR="$(grep -ci 'Set-Cookie:.*hamsu_admin_login_challenge=.*Path=/' "$HDR" || true)"
DOMAIN="$(grep -ci 'Set-Cookie:.*hamsu_admin_login_challenge=.*Domain=' "$HDR" || true)"
MAXAGE="$(grep -ci 'Set-Cookie:.*hamsu_admin_login_challenge=.*Max-Age=300' "$HDR" || true)"

echo "deployed_revision=${HAMSU_DEPLOYED_REVISION:-unknown}"
echo "admin_origin=$ADMIN_ORIGIN"
echo "challenge_get_active=$ACTIVE"
echo "challenge_get_source=$SRC"
echo "challenge_get_json_id_present=$HAS_BODY_ID"
echo "set_cookie_present=$HAS_SET"
echo "secure=$SECURE"
echo "httponly=$HTTPONLY"
echo "samesite_lax=$SAMESITE"
echo "path_root=$PATHR"
echo "domain_attr=$DOMAIN"
echo "max_age_300=$MAXAGE"

TOTP_BODY="$(mktemp)"
curl -sS -o "$TOTP_BODY" -X POST "$ADMIN_ORIGIN/api/auth/login" \
  -H 'Content-Type: application/json' \
  -H "Cookie: hamsu_admin_login_challenge=$ID" \
  --data-binary '{"totp":"000000"}'
CODE="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("code") or "")' "$TOTP_BODY")"
SRC2="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("challenge_source") or "")' "$TOTP_BODY")"
echo "cookie_totp_code=$CODE"
echo "cookie_totp_source=$SRC2"
rm -f "$TOTP_BODY"

$COMPOSE exec -T postgres-admin psql -U hamsu_admin -d admin -v ON_ERROR_STOP=1 \
  -c "UPDATE admin_login_challenge SET consumed_at = NOW() WHERE challenge_id = '$ID';" >/dev/null
unset ID

OK=1
[[ "$ACTIVE" == "True" || "$ACTIVE" == "true" ]] || OK=0
[[ "$SRC" == "body" ]] || OK=0
[[ "$HAS_SET" -ge 1 ]] || OK=0
[[ "$SECURE" -ge 1 ]] || OK=0
[[ "$HTTPONLY" -ge 1 ]] || OK=0
[[ "$SAMESITE" -ge 1 ]] || OK=0
[[ "$PATHR" -ge 1 ]] || OK=0
[[ "$DOMAIN" -eq 0 ]] || OK=0
[[ "$MAXAGE" -ge 1 ]] || OK=0
[[ "$CODE" == "INVALID_TOTP" || "$CODE" == "TOTP_REQUIRED" || "$CODE" == "IDP_UNAVAILABLE" ]] || OK=0
[[ "$SRC2" == "cookie" ]] || OK=0

if [[ "$OK" -eq 1 ]]; then
  echo "RESULT=PASS"
  exit 0
fi
echo "RESULT=FAIL"
exit 1
