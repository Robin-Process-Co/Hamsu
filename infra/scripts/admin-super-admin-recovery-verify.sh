#!/usr/bin/env bash
# Post D-131 recovery verification (safe metadata only; no secrets).
set -euo pipefail
ROOT="${HAMSU_ROOT:-/opt/hamsu}"
cd "$ROOT"
COMPOSE="docker compose -f docker-compose.dev.yml -f docker-compose.vault.yml"

mkdir -p "$ROOT/var/admin-recovery"
chmod 700 "$ROOT/var/admin-recovery"
CID="$($COMPOSE ps -q admin-panel)"
if [[ -n "$CID" ]]; then
  docker cp "$CID:/tmp/admin-recovery/." "$ROOT/var/admin-recovery/" 2>/dev/null || true
  chmod 600 "$ROOT/var/admin-recovery/"*.cred 2>/dev/null || true
fi

echo "credential_files_present=$(ls -1 "$ROOT/var/admin-recovery/"*.cred 2>/dev/null | wc -l | tr -d ' ')"
echo "credential_dir_mode=$(stat -c '%a' "$ROOT/var/admin-recovery" 2>/dev/null || echo unknown)"

$COMPOSE exec -T postgres-admin psql -U hamsu_admin -d admin -v ON_ERROR_STOP=1 <<'SQL'
SELECT singleton_key,
       username,
       (password_changed_at IS NULL) AS needs_password_change,
       (totp_verified_at IS NULL) AS needs_totp,
       (recovery_at IS NOT NULL) AS recovered
FROM admin_super_admin_singleton;

SELECT COUNT(*) AS super_admin_rows
FROM admin_super_admin_singleton
WHERE singleton_key = 'super_admin';

SELECT COUNT(*) AS active_sessions
FROM admin_auth_session
WHERE revoked_at IS NULL
  AND keycloak_user_id = (
    SELECT keycloak_user_id FROM admin_super_admin_singleton WHERE singleton_key = 'super_admin'
  );

SELECT COUNT(*) AS open_challenges
FROM admin_login_challenge
WHERE consumed_at IS NULL
  AND lower(username) = lower((
    SELECT username FROM admin_super_admin_singleton WHERE singleton_key = 'super_admin'
  ));

SELECT action,
       status,
       (detail->>'pending_setup') AS pending_setup,
       (detail->>'otp_cleared') AS otp_cleared
FROM admin_panel_audit
WHERE action = 'admin.recovery.reset'
ORDER BY timestamp DESC
LIMIT 1;
SQL

# IdP: exactly one super_admin role user; zero OTP credentials for that user.
$COMPOSE exec -T admin-panel node <<'NODE'
const idp = (process.env.ADMIN_IDP_URL || "http://keycloak-admin:8080").replace(/\/$/, "");
async function main() {
  const body = new URLSearchParams({
    grant_type: "password",
    client_id: "admin-cli",
    username: process.env.KEYCLOAK_ADMIN_ADMIN_USER || "admin",
    password:
      process.env.KEYCLOAK_ADMIN_ADMIN_PASSWORD ||
      process.env.KEYCLOAK_ADMIN_PASSWORD ||
      "",
  });
  const tokRes = await fetch(`${idp}/realms/master/protocol/openid-connect/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!tokRes.ok) {
    console.log(`idp_master_token_ok=0 http=${tokRes.status}`);
    process.exit(1);
  }
  const { access_token: token } = await tokRes.json();
  const auth = { Authorization: `Bearer ${token}` };
  const roleRes = await fetch(`${idp}/admin/realms/hamsu-admin/roles/super_admin/users`, {
    headers: auth,
  });
  if (!roleRes.ok) {
    console.log(`idp_role_list_ok=0 http=${roleRes.status}`);
    process.exit(1);
  }
  const users = await roleRes.json();
  console.log(`idp_super_admin_count=${Array.isArray(users) ? users.length : -1}`);
  console.log(`idp_super_admin_username=${users?.[0]?.username || "missing"}`);
  const userId = users?.[0]?.id;
  if (!userId) process.exit(1);
  const credRes = await fetch(
    `${idp}/admin/realms/hamsu-admin/users/${userId}/credentials`,
    { headers: auth },
  );
  if (!credRes.ok) {
    console.log(`idp_credentials_ok=0 http=${credRes.status}`);
    process.exit(1);
  }
  const creds = await credRes.json();
  const otp = creds.filter((c) => {
    const t = String(c?.type || "").toLowerCase();
    return t.includes("otp") || t.includes("totp") || t.includes("authenticator");
  });
  console.log(`idp_otp_credential_count=${otp.length}`);
  console.log(`idp_password_credential_present=${creds.some((c) => c.type === "password") ? 1 : 0}`);
}
main().catch((e) => {
  console.error("idp_verify_failed");
  process.exit(1);
});
NODE

echo "RESULT=VERIFY_COMPLETE"
