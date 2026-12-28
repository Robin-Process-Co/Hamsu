/**
 * Disposable-test helper only. Not a production authentication path.
 * Inserts an Admin DB session row for a non-super-admin principal.
 * Callers must set HAMSU_ADMIN_SESSION_TEST_FIXTURE=1 so loadSession skips IdP probes.
 */
const { randomUUID } = require("crypto");

/**
 * An active account in the operator registry, through the states the database enforces. Synthetic:
 * the panel has no way to create one before the check of D-056 exists.
 */
async function registerOperatorForTests(db, { keycloakUserId, username }) {
  const known = await db.query(`SELECT 1 FROM admin_operator_account WHERE keycloak_user_id = $1`, [keycloakUserId]);
  if (known.rows[0]) return;
  const id = randomUUID();
  await db.query(
    `INSERT INTO admin_operator_account (registry_id, username, display_name, work_email, status, created_by, created_at, updated_at)
     VALUES ($1, $2, 'Synthetic Operator', $3, 'provisioning', 'test', NOW(), NOW())`, [id, username, `${username}@example.test`]);
  await db.query(
    `UPDATE admin_operator_account SET keycloak_user_id = $2, status = 'setup_password', version = 1,
       temp_credential_expires_at = NOW() + INTERVAL '1 day' WHERE registry_id = $1`, [id, keycloakUserId]);
  await db.query(`UPDATE admin_operator_account SET status = 'setup_totp', password_changed_at = NOW(), version = 2 WHERE registry_id = $1`, [id]);
  await db.query(`UPDATE admin_operator_account SET status = 'active', totp_verified_at = NOW(), version = 3 WHERE registry_id = $1`, [id]);
}

/**
 * @param {{ query: Function }} db
 * @param {{ keycloakUserId: string, username: string, state?: string }} input
 */
async function mintOperatorSessionForTests(db, input) {
  const username = String(input.username || "").trim();
  if (!username) throw new Error("USERNAME_REQUIRED");
  const keycloakUserId = String(input.keycloakUserId || "").trim();
  if (!keycloakUserId) throw new Error("KEYCLOAK_USER_ID_REQUIRED");

  const singleton = await db.query(
    `SELECT keycloak_user_id FROM admin_super_admin_singleton
     WHERE singleton_key = 'super_admin' AND keycloak_user_id = $1`,
    [keycloakUserId],
  );
  if (singleton.rows[0]) {
    throw new Error("USE_SUPER_ADMIN_LOGIN_PATH");
  }

  await registerOperatorForTests(db, { keycloakUserId, username });
  const sessionId = randomUUID();
  const state = input.state || "active";
  await db.query(
    `INSERT INTO admin_auth_session (
       session_id, keycloak_user_id, state, created_at, last_activity_at,
       absolute_expires_at, revoked_at, username, access_token_ciphertext, principal_kind
     ) VALUES ($1,$2,$3,NOW(),NOW(),NOW() + INTERVAL '12 hours',NULL,$4,$5,'operator')`,
    [sessionId, keycloakUserId, state, username, input.accessTokenCiphertext || null],
  );
  return sessionId;
}

module.exports = { mintOperatorSessionForTests, registerOperatorForTests };
