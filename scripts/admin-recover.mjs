/**
 * D-131 Super Admin recovery worker.
 * Generates a temporary password (random always; never prints it), resets IdP
 * credentials, removes OTP/TOTP, revokes sessions/challenges, and marks the
 * Admin DB singleton as pending setup (password + TOTP enrollment required).
 */
import { randomBytes, randomUUID } from "crypto";
import { readFileSync, writeFileSync, chmodSync, mkdirSync } from "fs";
import { join } from "path";

const idp = (process.env.ADMIN_IDP_URL || "").replace(/\/$/, "");
const realm = "hamsu-admin";
const outDir = process.env.ADMIN_RECOVERY_OUT_DIR || "/tmp/admin-recovery";
const operator = process.env.ADMIN_RECOVERY_OPERATOR || "operator";
// In the panel's container: its own login, which may do all of this (D-190).
const dbUrl = process.env.ADMIN_DB_URL
  || (process.env.ADMIN_DB_URL_FILE ? readFileSync(process.env.ADMIN_DB_URL_FILE, "utf8").trim() : "");
const appEnv = (process.env.HAMSU_APP_ENV || "development").toLowerCase();

function fail(code, message) {
  console.error(`admin-recover: ${code}: ${message}`);
  process.exit(1);
}

/**
 * Temporary password for the restricted setup journey: random in every environment, never the
 * development bootstrap value (D-131, super-admin.md section 2.4), which the realm's password
 * policy refuses as well (D-164).
 */
function temporaryPassword() {
  return randomBytes(24).toString("base64url");
}

function isOtpCredential(cred) {
  const type = String(cred?.type || "").toLowerCase();
  return (
    type === "otp" ||
    type === "totp" ||
    type.includes("otp") ||
    type.includes("authenticator")
  );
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

async function listCredentials(auth, userId) {
  const res = await fetch(
    `${idp}/admin/realms/${realm}/users/${userId}/credentials`,
    { headers: auth },
  );
  if (!res.ok) {
    fail("IDP_CREDENTIALS", `list credentials HTTP ${res.status}`);
  }
  return res.json();
}

async function deleteAllOtpCredentials(auth, userId) {
  const creds = await listCredentials(auth, userId);
  for (const c of creds) {
    if (!isOtpCredential(c)) continue;
    const del = await fetch(
      `${idp}/admin/realms/${realm}/users/${userId}/credentials/${c.id}`,
      { method: "DELETE", headers: auth },
    );
    if (!del.ok && del.status !== 404) {
      fail("IDP_OTP_DELETE", `delete credential ${c.id} HTTP ${del.status}`);
    }
  }
  const remaining = (await listCredentials(auth, userId)).filter(isOtpCredential);
  if (remaining.length > 0) {
    fail(
      "IDP_OTP_RESIDUAL",
      `OTP credentials remain after delete (${remaining.length}); refusing incomplete recovery`,
    );
  }
}

async function clearUserRequiredActions(auth, userId) {
  const getUser = await fetch(`${idp}/admin/realms/${realm}/users/${userId}`, {
    headers: auth,
  });
  if (!getUser.ok) {
    fail("IDP_USER", `load user HTTP ${getUser.status}`);
  }
  const user = await getUser.json();
  const username = user.username || "hamsuadmin";
  // Minimal representation only — spreading the full Admin API user object
  // (access/userProfileMetadata/etc.) causes Keycloak 26 update failures.
  const put = await fetch(`${idp}/admin/realms/${realm}/users/${userId}`, {
    method: "PUT",
    headers: auth,
    body: JSON.stringify({
      id: userId,
      username,
      enabled: user.enabled !== false,
      emailVerified: true,
      email: user.email || `${username}@admin.local`,
      firstName: user.firstName || "Super",
      lastName: user.lastName || "Admin",
      requiredActions: [],
    }),
  });
  if (!put.ok) {
    fail("IDP_USER", `clear requiredActions HTTP ${put.status}`);
  }
}

/**
 * The panel finishes a recovery with its setup client, which is closed outside setup (D-164). The next
 * run of admin-idp-clients-provision.sh closes it again once the new authenticator is registered.
 */
async function openSetupClient(auth) {
  const url = `${idp}/admin/realms/${realm}/clients`;
  const res = await fetch(`${url}?clientId=hamsu-admin-singleton-setup`, { headers: auth });
  if (!res.ok) fail("IDP_SETUP_CLIENT", `load setup client HTTP ${res.status}`);
  const [client] = await res.json();
  if (!client || client.enabled) return;
  const put = await fetch(`${url}/${client.id}`, {
    method: "PUT",
    headers: auth,
    body: JSON.stringify({ ...client, enabled: true }),
  });
  if (!put.ok) fail("IDP_SETUP_CLIENT", `open setup client HTTP ${put.status}`);
}

async function main() {
  if (!idp) fail("CONFIG", "ADMIN_IDP_URL required");
  if (!dbUrl) fail("CONFIG", "ADMIN_DB_URL or ADMIN_DB_URL_FILE required");
  if (appEnv === "production") {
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
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('admin_super_admin_recovery'))",
    );

    const singleton = await client.query(
      `SELECT keycloak_user_id, username FROM admin_super_admin_singleton
       WHERE singleton_key = 'super_admin' FOR UPDATE`,
    );
    if (singleton.rowCount !== 1) {
      fail("ACCOUNT_MISSING", "singleton row missing or ambiguous");
    }
    const { keycloak_user_id: userId, username } = singleton.rows[0];

    const token = await masterToken();
    const auth = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    const roleUsersRes = await fetch(
      `${idp}/admin/realms/${realm}/roles/super_admin/users`,
      { headers: auth },
    );
    if (!roleUsersRes.ok) fail("IDP", `list super_admin HTTP ${roleUsersRes.status}`);
    const roleUsers = await roleUsersRes.json();
    if (
      !Array.isArray(roleUsers) ||
      roleUsers.length !== 1 ||
      roleUsers[0].id !== userId
    ) {
      fail(
        "SINGLETON_VIOLATED",
        "IdP super_admin count/id mismatch; refusing create/repair",
      );
    }

    await openSetupClient(auth);
    const password = temporaryPassword();
    const reset = await fetch(
      `${idp}/admin/realms/${realm}/users/${userId}/reset-password`,
      {
        method: "PUT",
        headers: auth,
        body: JSON.stringify({
          type: "password",
          value: password,
          temporary: false,
        }),
      },
    );
    if (!reset.ok) {
      incomplete = true;
      fail("IDP_PASSWORD", `reset-password HTTP ${reset.status}`);
    }

    // Product setup is Admin-DB enforced (pending password + TOTP). Clear IdP
    // requiredActions so Resource Owner Password Grant can start that journey.
    await clearUserRequiredActions(auth, userId);
    await deleteAllOtpCredentials(auth, userId);

    const logout = await fetch(
      `${idp}/admin/realms/${realm}/users/${userId}/logout`,
      { method: "POST", headers: auth },
    );
    if (!logout.ok && logout.status !== 204) {
      console.error(
        `admin-recover: warning logout HTTP ${logout.status} (continuing after OTP wipe)`,
      );
    }

    // PENDING_SETUP: null timestamps force setup_password → setup_totp (D-130/D-131).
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
    await client.query(
      `UPDATE admin_login_challenge SET consumed_at = NOW()
       WHERE consumed_at IS NULL
         AND (keycloak_user_id = $1 OR lower(username) = lower($2))`,
      [userId, username],
    );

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
        JSON.stringify({
          username,
          env: appEnv,
          pending_setup: true,
          otp_cleared: true,
        }),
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
    console.log(
      "admin-recover: pending_setup=password_then_totp; prior OTP and sessions invalidated",
    );
  } catch (err) {
    incomplete = true;
    try {
      await client.query("ROLLBACK");
    } catch {
      /* ignore */
    }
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
          JSON.stringify({
            error: String(err && err.message ? err.message : err),
          }),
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
      console.error(
        "admin-recover: incomplete recovery reported; do not assume access is unlocked",
      );
    }
  }
}

main();
