/**
 * Ordinary-runtime (fixture OFF): IdP account lookup failure/absence denies access
 * and does not authorize from session-stored identity alone.
 * Not an interactive operator-login acceptance test.
 */
const assert = require("assert");
const { randomUUID } = require("crypto");
const path = require("path");

if (!process.env.ADMIN_DB_URL) {
  console.error("d133-idp-lookup-failclosed: ADMIN_DB_URL required");
  process.exit(1);
}

delete process.env.HAMSU_ADMIN_SESSION_TEST_FIXTURE;
process.env.NODE_ENV = process.env.NODE_ENV || "test";
process.env.HAMSU_APP_ENV = "test";
process.env.ADMIN_SESSION_SECRET =
  process.env.ADMIN_SESSION_SECRET || "d133-integration-test-session-secret-32b";

const { register } = require("ts-node");
register({
  transpileOnly: true,
  compilerOptions: {
    module: "commonjs",
    moduleResolution: "node",
    esModuleInterop: true,
    skipLibCheck: true,
  },
  project: path.join(__dirname, "../../tsconfig.json"),
});

async function run() {
  const idp = require("./admin-idp.ts");
  const originalFind = idp.findUserById;

  delete require.cache[require.resolve("./admin-auth-service.ts")];
  const { loadSession } = require("./admin-auth-service.ts");
  const { query, ensureAdminSchema, getAdminPool } = require("./admin-db.ts");
  const { ownerQuery } = require("./test-fixtures/admin-owner-db.cjs");

  await ensureAdminSchema();
  await ownerQuery(`DELETE FROM admin_auth_session`);
  // Keep real singleton untouched if present — use a non-SA principal only.
  const opId = `op-lookup-${randomUUID()}`;
  const sessionId = randomUUID();
  await query(
    `INSERT INTO admin_auth_session (
       session_id, keycloak_user_id, state, created_at, last_activity_at,
       absolute_expires_at, revoked_at, username
     ) VALUES ($1,$2,'active',NOW(),NOW(),NOW() + INTERVAL '12 hours',NULL,$3)`,
    [sessionId, opId, `op_${randomUUID().slice(0, 8)}`],
  );

  // Absence
  idp.findUserById = async () => null;
  assert.equal(await loadSession(sessionId), null);
  {
    const { rows } = await query(
      `SELECT revoked_at IS NOT NULL AS revoked FROM admin_auth_session WHERE session_id=$1`,
      [sessionId],
    );
    assert.equal(rows[0].revoked, true);
  }

  // An outage refuses the request and keeps the session.
  const sessionId2 = randomUUID();
  await query(
    `INSERT INTO admin_auth_session (
       session_id, keycloak_user_id, state, created_at, last_activity_at,
       absolute_expires_at, revoked_at, username
     ) VALUES ($1,$2,'active',NOW(),NOW(),NOW() + INTERVAL '12 hours',NULL,$3)`,
    [sessionId2, `op-lookup2-${randomUUID()}`, `op2_${randomUUID().slice(0, 8)}`],
  );
  idp.findUserById = async () => {
    throw new Error("CANARY_IDP_TIMEOUT_should_not_leak");
  };
  assert.equal(await loadSession(sessionId2), null);
  const revokedAt = async () => (await query(`SELECT revoked_at FROM admin_auth_session WHERE session_id = $1`, [sessionId2])).rows[0].revoked_at;
  assert.equal(await revokedAt(), null);

  // Signing out during that outage ends the session, and the old cookie stays useless afterwards.
  const logoutHandler = require("../pages/api/auth/logout.ts").default;
  const cookie = `hamsu_admin_session=${sessionId2}`;
  const reply = { headers: {}, getHeader() {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  await logoutHandler({ method: "POST", headers: { cookie } }, reply);
  assert.deepEqual([reply.code, reply.body], [200, { ok: true, identityProviderSignedOut: null }]);
  assert.ok(await revokedAt());
  idp.findUserById = async (id) => ({ id, username: "back", enabled: true });
  assert.equal(await loadSession(sessionId2), null, "not revived when the provider returns");
  const { rows: signOuts } = await query(`SELECT detail FROM admin_panel_audit WHERE action = 'admin.logout' ORDER BY timestamp DESC LIMIT 1`);
  assert.deepEqual(signOuts[0].detail, { panelSession: "ended", identityProvider: "none" });

  // Writes the panel makes itself need the provider's word on the account.
  const { refuseUnconfirmedOperator } = require("./operator-refusal.ts");
  const answer = async (find) => {
    idp.findUserById = find;
    const res = { status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    const refused = await refuseUnconfirmedOperator({ sessionId: randomUUID(), keycloakUserId: "op", username: "op", state: "active", accessToken: null }, res);
    return [refused, res.code, res.body?.code];
  };
  assert.deepEqual(await answer(async () => { throw new Error("down"); }), [true, 503, "IDENTITY_UNAVAILABLE"]);
  assert.deepEqual(await answer(async () => null), [true, 401, "OPERATOR_TOKEN_INVALID"]);
  assert.deepEqual(await answer(async () => ({ id: "op", username: "op", enabled: true })), [false, undefined, undefined]);

  // Enabled success path under fixture OFF (synthetic IdP stub)
  const sessionId3 = randomUUID();
  const enabledId = `op-ok-${randomUUID()}`;
  await query(
    `INSERT INTO admin_auth_session (
       session_id, keycloak_user_id, state, created_at, last_activity_at,
       absolute_expires_at, revoked_at, username
     ) VALUES ($1,$2,'active',NOW(),NOW(),NOW() + INTERVAL '12 hours',NULL,$3)`,
    [sessionId3, enabledId, "stub_user"],
  );
  idp.findUserById = async (id) =>
    id === enabledId
      ? { id: enabledId, username: "stub_user_idp", enabled: true }
      : null;
  const ok = await loadSession(sessionId3);
  assert.ok(ok);
  assert.equal(ok.keycloakUserId, enabledId);
  assert.equal(ok.username, "stub_user_idp");

  // Disable → deny + revoke
  idp.findUserById = async () => ({
    id: enabledId,
    username: "stub_user_idp",
    enabled: false,
  });
  assert.equal(await loadSession(sessionId3), null);

  idp.findUserById = originalFind;
  await ownerQuery(`DELETE FROM admin_auth_session WHERE session_id IN ($1,$2,$3)`, [
    sessionId,
    sessionId2,
    sessionId3,
  ]);
  await getAdminPool().end();
  console.log("d133-idp-lookup-failclosed.test.cjs: ok");
}

run().catch(async (err) => {
  console.error(err);
  process.exit(1);
});
