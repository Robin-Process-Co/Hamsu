/**
 * Disposable-test helper only. Not a production authentication path.
 * Inserts an Admin DB session row for a non-super-admin principal.
 * Callers must set HAMSU_ADMIN_SESSION_TEST_FIXTURE=1 so loadSession skips IdP probes.
 */
const { randomUUID } = require("crypto");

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

  const sessionId = randomUUID();
  const state = input.state || "active";
  await db.query(
    `INSERT INTO admin_auth_session (
       session_id, keycloak_user_id, state, created_at, last_activity_at,
       absolute_expires_at, revoked_at, username, access_token_ciphertext
     ) VALUES ($1,$2,$3,NOW(),NOW(),NOW() + INTERVAL '12 hours',NULL,$4,$5)`,
    [sessionId, keycloakUserId, state, username, input.accessTokenCiphertext || null],
  );
  return sessionId;
}

module.exports = { mintOperatorSessionForTests };
