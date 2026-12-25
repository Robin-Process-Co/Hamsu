#!/usr/bin/env bash
# Controlled fixture: insert a short-lived login challenge, then prove TOTP POST
# without cookie but with body challenge_id reaches INVALID_TOTP (not CHALLENGE_REQUIRED).
# Never prints secrets, passwords, TOTP codes, or challenge ids.
set -euo pipefail
ROOT="${HAMSU_ROOT:-/opt/hamsu}"
cd "$ROOT"
COMPOSE="docker compose -f docker-compose.dev.yml -f docker-compose.vault.yml"
ADMIN_ORIGIN="${ADMIN_PANEL_ORIGIN:-}"
if [[ -z "$ADMIN_ORIGIN" ]]; then
  set -a; source "$ROOT/.env" 2>/dev/null || true; set +a
  ADMIN_ORIGIN="${ADMIN_PANEL_ORIGIN:-https://norvex407.site}"
fi

META_OUT="$(mktemp)"
BODY_OUT="$(mktemp)"
trap 'rm -f "$META_OUT" "$BODY_OUT"' EXIT

# Create challenge inside the running Admin container using the same seal + DB as production.
$COMPOSE exec -T admin-panel node >"$META_OUT" <<'NODE'
const { createHash, createCipheriv, randomBytes } = require("crypto");
const { Client } = require("pg");
const { randomUUID } = require("crypto");

function keyBytes() {
  const secret = process.env.ADMIN_SESSION_SECRET || "dev-admin-session-secret-change-me";
  return createHash("sha256").update(secret).digest();
}
function seal(plaintext) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyBytes(), iv);
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString("base64url");
}

(async () => {
  const challengeId = randomUUID();
  const expires = new Date(Date.now() + 5 * 60 * 1000).toISOString();
  const client = new Client({ connectionString: require("fs").readFileSync(process.env.ADMIN_DB_URL_FILE, "utf8").trim() });
  await client.connect();
  await client.query(
    `INSERT INTO admin_login_challenge (
      challenge_id, username, password_ciphertext, keycloak_user_id, created_at, expires_at
    ) VALUES ($1,$2,$3,$4,NOW(),$5)`,
    [challengeId, "fixture-continuity", seal("not-the-real-password"), null, expires],
  );
  await client.end();
  // Machine-readable only: challenge id on its own line for the shell (not printed by caller).
  process.stdout.write(challengeId + "\n");
  process.stderr.write("fixture_challenge_inserted=1\n");
})().catch((e) => {
  console.error("fixture_insert_failed");
  process.exit(1);
});
NODE

CHALLENGE_ID="$(head -n1 "$META_OUT" | tr -d '\r\n')"
if [[ -z "$CHALLENGE_ID" || ${#CHALLENGE_ID} -lt 32 ]]; then
  echo "FAIL: fixture challenge insert produced no id"
  exit 1
fi
echo "fixture_challenge_inserted=1"
echo "admin_origin=$ADMIN_ORIGIN"
echo "deployed_revision=$(grep -E '^HAMSU_DEPLOYED_REVISION=' .env | cut -d= -f2-)"

# Body-only invalid TOTP (no Cookie header)
HTTP="$(curl -sS -o "$BODY_OUT" \
  -X POST "$ADMIN_ORIGIN/api/auth/login" \
  -H 'Content-Type: application/json' \
  --data-binary "{\"totp\":\"000000\",\"challenge_id\":\"$CHALLENGE_ID\"}" \
  -w '%{http_code}')"
CODE="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("code") or "")' "$BODY_OUT")"
SRC="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("challenge_source") or "")' "$BODY_OUT")"
echo "body_only_http=$HTTP"
echo "body_only_code=$CODE"
echo "body_only_challenge_source=$SRC"

# Neither cookie nor body
HTTP2="$(curl -sS -o "$BODY_OUT" \
  -X POST "$ADMIN_ORIGIN/api/auth/login" \
  -H 'Content-Type: application/json' \
  --data-binary '{"totp":"000000"}' \
  -w '%{http_code}')"
CODE2="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("code") or "")' "$BODY_OUT")"
SRC2="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("challenge_source") or "")' "$BODY_OUT")"
echo "neither_http=$HTTP2"
echo "neither_code=$CODE2"
echo "neither_challenge_source=$SRC2"

# Consume fixture row
$COMPOSE exec -T postgres-admin psql -U hamsu_admin -d admin -v ON_ERROR_STOP=1 \
  -c "UPDATE admin_login_challenge SET consumed_at = NOW() WHERE challenge_id = '$CHALLENGE_ID' AND consumed_at IS NULL;" >/dev/null

unset CHALLENGE_ID

OK=1
# With a fixture password that is not the IdP password, IdP returns INVALID_CREDENTIALS → INVALID_TOTP
# or IDP_UNAVAILABLE; either proves we passed challenge lookup.
if [[ "$CODE" != "INVALID_TOTP" && "$CODE" != "TOTP_REQUIRED" && "$CODE" != "IDP_UNAVAILABLE" && "$CODE" != "INVALID_CREDENTIALS" ]]; then
  echo "FAIL: body path did not pass challenge lookup (code=$CODE)"
  OK=0
fi
if [[ "$SRC" != "body" ]]; then
  echo "FAIL: expected challenge_source=body"
  OK=0
fi
if [[ "$CODE2" != "CHALLENGE_REQUIRED" ]]; then
  echo "FAIL: expected CHALLENGE_REQUIRED without ticket (code=$CODE2)"
  OK=0
fi
if [[ "$OK" -eq 1 ]]; then
  echo "RESULT=PASS"
  exit 0
fi
echo "RESULT=FAIL"
exit 1
