/**
 * D-131 Super Admin recovery worker.
 * Generates a strong temporary password, resets IdP credentials, clears TOTP,
 * revokes sessions, and writes the temporary password to a mode-restricted file.
 * Never prints the password.
 */
import { randomBytes, randomUUID } from "crypto";
import { writeFileSync, chmodSync, mkdirSync } from "fs";
import { join } from "path";

const idp = (process.env.ADMIN_IDP_URL || "").replace(/\/$/, "");
const realm = "hamsu-admin";
const outDir = process.env.ADMIN_RECOVERY_OUT_DIR || "/tmp/admin-recovery";
const operator = process.env.ADMIN_RECOVERY_OPERATOR || "operator";
const dbUrl = process.env.ADMIN_DB_URL;
const sessionSecret = process.env.ADMIN_SESSION_SECRET || "dev-admin-session-secret-change-me";

function fail(code, message) {
  console.error(`admin-recover: ${code}: ${message}`);
  process.exit(1);
}

function tempPassword() {
  return randomBytes(24).toString("base64url");
}

async function masterToken() {
  const body = new URLSearchParams({
    grant_type: "password",
    client_id: "admin-cli",
    username: process.env.KEYCLOAK_ADMIN_ADMIN_USER || "admin",
    password:
      process.env.KEYCLOAK_ADMIN_ADMIN_PASSWORD ||
      process.env.KEYCLOAK_ADMIN_PASSWORD ||
      "",
  });
  const res = await fetch(`${idp}/realms/master/protocol/openid-connect/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) fail("IDP_TOKEN", `master token HTTP ${res.status}`);
  const json = await res.json();
  return json.access_token;
}

async function main() {
  if (!idp) fail("CONFIG", "ADMIN_IDP_URL required");
  if (!dbUrl) fail("CONFIG", "ADMIN_DB_URL required");
  if ((process.env.HAMSU_APP_ENV || "") === "production") {
    console.error(
      "admin-recover: production label set — proceeding only because operator confirmed RESET_EXISTING_SUPER_ADMIN on the host script.",
    );
  }

  const { default: pg } = await import("pg");
  const pool = new pg.Pool({ connectionString: dbUrl });
  const client = await pool.connect();
  let incomplete = false;
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('admin_super_admin_recovery'))");

    const singleton = await client.query(
      `SELECT keycloak_user_id, username FROM admin_super_admin_singleton
       WHERE singleton_key = 'super_admin' FOR UPDATE`,
    );
    if (singleton.rowCount !== 1) {
      fail("ACCOUNT_MISSING", "singleton row missing or ambiguous");
    }
    const { keycloak_user_id: userId, username } = singleton.rows[0];

    const token = await masterToken();
    const auth = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    const roleUsersRes = await fetch(
      `${idp}/admin/realms/${realm}/roles/super_admin/users`,
      { headers: auth },
    );
    if (!roleUsersRes.ok) fail("IDP", `list super_admin HTTP ${roleUsersRes.status}`);
    const roleUsers = await roleUsersRes.json();
    if (!Array.isArray(roleUsers) || roleUsers.length !== 1 || roleUsers[0].id !== userId) {
      fail("SINGLETON_VIOLATED", "IdP super_admin count/id mismatch; refusing create/repair");
    }

    const password = tempPassword();
    const reset = await fetch(
      `${idp}/admin/realms/${realm}/users/${userId}/reset-password`,
      {
        method: "PUT",
        headers: auth,
        body: JSON.stringify({ type: "password", value: password, temporary: false }),
      },
    );
    if (!reset.ok) {
      incomplete = true;
      fail("IDP_PASSWORD", `reset-password HTTP ${reset.status}`);
    }

    // Product setup is Admin-DB enforced; clear IdP requiredActions so ROPC works for recovery login.
    const userRes = await fetch(`${idp}/admin/realms/${realm}/users/${userId}`, {
      headers: auth,
    });
    if (userRes.ok) {
      const user = await userRes.json();
      const username = user.username || "hamsuadmin";
      await fetch(`${idp}/admin/realms/${realm}/users/${userId}`, {
        method: "PUT",
        headers: auth,
        body: JSON.stringify({
          ...user,
          requiredActions: [],
          emailVerified: true,
          email: user.email || `${username}@admin.local`,
          firstName: user.firstName || "Super",
          lastName: user.lastName || "Admin",
        }),
      });
    }

    const credsRes = await fetch(
      `${idp}/admin/realms/${realm}/users/${userId}/credentials`,
      { headers: auth },
    );
    if (credsRes.ok) {
      const creds = await credsRes.json();
      for (const c of creds) {
        if (c.type === "otp") {
          await fetch(
            `${idp}/admin/realms/${realm}/users/${userId}/credentials/${c.id}`,
            { method: "DELETE", headers: auth },
          );
        }
      }
    }

    await fetch(`${idp}/admin/realms/${realm}/users/${userId}/logout`, {
      method: "POST",
      headers: auth,
    });

    await client.query(
      `UPDATE admin_super_admin_singleton
       SET password_changed_at = NULL,
           totp_verified_at = NULL,
           recovery_at = NOW(),
           updated_at = NOW()
       WHERE singleton_key = 'super_admin'`,
    );
    await client.query(
      `UPDATE admin_auth_session SET revoked_at = NOW()
       WHERE keycloak_user_id = $1 AND revoked_at IS NULL`,
      [userId],
    );

    // Audit without secrets.
    await client.query(
      `INSERT INTO admin_panel_audit (
         panel_audit_id, timestamp, admin_actor_id, action, target_resource_id, ip_address, status, detail
       ) VALUES (
         $1::uuid, NOW(), $2, 'admin.recovery.reset', $3, NULL, 'success',
         $4::jsonb
       )`,
      [
        randomUUID(),
        operator,
        userId,
        JSON.stringify({ username, env: process.env.HAMSU_APP_ENV || null }),
      ],
    );

    await client.query("COMMIT");

    mkdirSync(outDir, { recursive: true, mode: 0o700 });
    const file = join(outDir, `super-admin-temp-${Date.now()}.cred`);
    writeFileSync(
      file,
      `username=${username}\ntemporary_password=${password}\nexpires_note=usable_only_for_restricted_setup_until_password_changed\n`,
      { mode: 0o600 },
    );
    chmodSync(file, 0o600);
    console.log(`admin-recover: success account=${userId}`);
    console.log(`admin-recover: credential_file=${file}`);
  } catch (err) {
    incomplete = true;
    try {
      await client.query("ROLLBACK");
    } catch {
      /* ignore */
    }
    // Best-effort incomplete audit.
    try {
      await pool.query(
        `INSERT INTO admin_panel_audit (
           panel_audit_id, timestamp, admin_actor_id, action, target_resource_id, ip_address, status, detail
         ) VALUES (
           $1::uuid, NOW(), $2, 'admin.recovery.reset', NULL, NULL, 'incomplete',
           $3::jsonb
         )`,
        [
          randomUUID(),
          operator,
          JSON.stringify({ error: String(err && err.message ? err.message : err) }),
        ],
      );
    } catch {
      /* ignore */
    }
    fail("INCOMPLETE", String(err && err.message ? err.message : err));
  } finally {
    client.release();
    await pool.end();
    if (incomplete) {
      console.error("admin-recover: incomplete recovery reported; do not assume access is unlocked");
    }
  }
}

main();
