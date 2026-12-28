/**
 * Session validation gates through the real registration-email-delivery handler.
 * Requires ADMIN_DB_URL + IDENTITY_DATABASE_URL (seeding) + IDENTITY_DATABASE_READ_URL. Sets HAMSU_ADMIN_SESSION_TEST_FIXTURE=1.
 */
const assert = require("assert");
const { randomUUID } = require("crypto");
const path = require("path");

if (!process.env.ADMIN_DB_URL || !process.env.IDENTITY_DATABASE_URL || !process.env.IDENTITY_DATABASE_READ_URL) {
  console.error("d133-session-gates: ADMIN_DB_URL, IDENTITY_DATABASE_URL and IDENTITY_DATABASE_READ_URL required");
  process.exit(1);
}

process.env.HAMSU_ADMIN_SESSION_TEST_FIXTURE = "1";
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

const { query, ensureAdminSchema, getAdminPool } = require("./admin-db.ts");
const { ownerQuery } = require("./test-fixtures/admin-owner-db.cjs");
const { loadSession, logoutSession, sessionCookieName } = require("./admin-auth-service.ts");
const { mintOperatorSessionForTests } = require("./test-fixtures/mint-operator-session.cjs");
const reportHandler = require("../pages/api/communications/registration-email-delivery.ts").default;

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    setHeader() {},
    getHeader() {
      return undefined;
    },
  };
}

function mockReq(sessionId) {
  const cookie = sessionId
    ? `${sessionCookieName()}=${encodeURIComponent(sessionId)}`
    : "";
  return {
    method: "GET",
    query: { limit: "10", offset: "0" },
    body: {},
    headers: cookie ? { cookie } : {},
    socket: { remoteAddress: "127.0.0.1" },
  };
}

async function seedIdentity() {
  const { Pool } = require("pg");
  const pool = new Pool({ connectionString: process.env.IDENTITY_DATABASE_URL });
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS registration_email_delivery_attempt (
        attempt_id UUID PRIMARY KEY,
        challenge_id UUID NULL,
        registration_request_id UUID NULL,
        recipient_email TEXT NOT NULL,
        status TEXT NOT NULL,
        error_code TEXT NULL,
        error_detail TEXT NULL,
        attempted_at TIMESTAMPTZ NOT NULL
      );
    `);
    await pool.query(`DELETE FROM registration_email_delivery_attempt`);
    await pool.query(
      `INSERT INTO registration_email_delivery_attempt (
         attempt_id, challenge_id, registration_request_id, recipient_email,
         status, error_code, error_detail, attempted_at
       ) VALUES ($1,NULL,NULL,'gate@example.test','smtp_unconfigured',
         'smtp_unconfigured','SMTP is not configured',NOW())`,
      [randomUUID()],
    );
  } finally {
    await pool.end();
  }
}

async function seedSuperAdmin(state = "active") {
  const keycloakUserId = `sa-${randomUUID()}`;
  const username = `sa_${randomUUID().slice(0, 8)}`;
  const passwordChanged =
    state === "setup_password" ? null : new Date().toISOString();
  const totpVerified =
    state === "active" ? new Date().toISOString() : null;
  await query(
    `INSERT INTO admin_super_admin_singleton (
       singleton_key, keycloak_user_id, username,
       password_changed_at, totp_verified_at, created_at, updated_at
     ) VALUES ('super_admin', $1, $2, $3, $4, NOW(), NOW())`,
    [keycloakUserId, username, passwordChanged, totpVerified],
  );
  const sessionId = randomUUID();
  await query(
    `INSERT INTO admin_auth_session (
       session_id, keycloak_user_id, state, created_at, last_activity_at,
       absolute_expires_at, revoked_at, username, principal_kind
     ) VALUES ($1,$2,$3,NOW(),NOW(),NOW() + INTERVAL '12 hours',NULL,$4,'super_admin')`,
    [sessionId, keycloakUserId, state, username],
  );
  return { sessionId, keycloakUserId };
}

async function run() {
  await ensureAdminSchema();
  await ownerQuery(`DELETE FROM admin_panel_audit`);
  await ownerQuery(`DELETE FROM admin_permission_grant`);
  await ownerQuery(`DELETE FROM admin_auth_session`);
  await ownerQuery(`DELETE FROM admin_super_admin_singleton`);
  await seedIdentity();

  // Missing session
  {
    const res = mockRes();
    await reportHandler(mockReq(undefined), res);
    assert.equal(res.statusCode, 401);
  }

  // Malformed session id
  {
    const res = mockRes();
    await reportHandler(mockReq("not-a-uuid"), res);
    assert.equal(res.statusCode, 401);
    assert.equal(await loadSession("not-a-uuid"), null);
  }

  // Unknown session
  {
    const res = mockRes();
    await reportHandler(mockReq(randomUUID()), res);
    assert.equal(res.statusCode, 401);
  }

  // Expired
  {
    const sa = await seedSuperAdmin("active");
    await query(
      `UPDATE admin_auth_session SET absolute_expires_at = NOW() - INTERVAL '1 minute' WHERE session_id = $1`,
      [sa.sessionId],
    );
    assert.equal(await loadSession(sa.sessionId), null);
    const res = mockRes();
    await reportHandler(mockReq(sa.sessionId), res);
    assert.equal(res.statusCode, 401);
    await ownerQuery(`DELETE FROM admin_auth_session`);
    await ownerQuery(`DELETE FROM admin_super_admin_singleton`);
  }

  // Revoked
  {
    const sa = await seedSuperAdmin("active");
    await query(
      `UPDATE admin_auth_session SET revoked_at = NOW() WHERE session_id = $1`,
      [sa.sessionId],
    );
    const res = mockRes();
    await reportHandler(mockReq(sa.sessionId), res);
    assert.equal(res.statusCode, 401);
    await ownerQuery(`DELETE FROM admin_auth_session`);
    await ownerQuery(`DELETE FROM admin_super_admin_singleton`);
  }

  // Setup incomplete (password) — must not run report list (IDENTITY unset → would 503)
  {
    const saved = process.env.IDENTITY_DATABASE_READ_URL;
    delete process.env.IDENTITY_DATABASE_READ_URL;
    for (const rel of [
      "./identity-read-db.ts",
      "./registration-email-delivery.ts",
      "../pages/api/communications/registration-email-delivery.ts",
    ]) {
      try {
        delete require.cache[require.resolve(rel)];
      } catch {
        /* ignore */
      }
    }
    const sa = await seedSuperAdmin("setup_password");
    const handler = require("../pages/api/communications/registration-email-delivery.ts").default;
    const res = mockRes();
    await handler(mockReq(sa.sessionId), res);
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.code, "SETUP_INCOMPLETE");
    process.env.IDENTITY_DATABASE_READ_URL = saved;
    await ownerQuery(`DELETE FROM admin_auth_session`);
    await ownerQuery(`DELETE FROM admin_super_admin_singleton`);
  }

  // Setup incomplete (TOTP) — same gate, no report list
  {
    const saved = process.env.IDENTITY_DATABASE_READ_URL;
    delete process.env.IDENTITY_DATABASE_READ_URL;
    const sa = await seedSuperAdmin("setup_totp");
    const handler = require("../pages/api/communications/registration-email-delivery.ts").default;
    const res = mockRes();
    await handler(mockReq(sa.sessionId), res);
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.code, "SETUP_INCOMPLETE");
    process.env.IDENTITY_DATABASE_READ_URL = saved;
    await ownerQuery(`DELETE FROM admin_auth_session`);
    await ownerQuery(`DELETE FROM admin_super_admin_singleton`);
    for (const rel of [
      "./identity-read-db.ts",
      "./registration-email-delivery.ts",
      "../pages/api/communications/registration-email-delivery.ts",
    ]) {
      try {
        delete require.cache[require.resolve(rel)];
      } catch {
        /* ignore */
      }
    }
  }

  // Legacy and current Main application cookies are not Admin sessions (D-136).
  {
    const handler = require("../pages/api/communications/registration-email-delivery.ts").default;
    for (const name of ["hamsu_main_session", "__Host-hamsu_session"]) {
      const res = mockRes();
      await handler(
        {
          method: "GET",
          query: {},
          body: {},
          headers: { cookie: `${name}=${randomUUID()}` },
          socket: { remoteAddress: "127.0.0.1" },
        },
        res,
      );
      assert.equal(res.statusCode, 401, name);
      assert.equal(res.body.code, "UNAUTHORIZED", name);
    }
    assert.equal(sessionCookieName(), "hamsu_admin_session");
  }

  // Valid fully authenticated super_admin
  {
    const sa = await seedSuperAdmin("active");
    const handler = require("../pages/api/communications/registration-email-delivery.ts").default;
    const res = mockRes();
    await handler(mockReq(sa.sessionId), res);
    assert.equal(res.statusCode, 200);
    assert.ok(Array.isArray(res.body.items));
    const loaded = await loadSession(sa.sessionId);
    await logoutSession(loaded);
    assert.equal(await loadSession(sa.sessionId), null);
    const nextSession = randomUUID();
    await query(
      `INSERT INTO admin_auth_session (
         session_id, keycloak_user_id, state, created_at, last_activity_at,
         absolute_expires_at, revoked_at, username, principal_kind
       ) VALUES ($1,$2,'active',NOW(),NOW(),NOW() + INTERVAL '12 hours',NULL,$3,'super_admin')`,
      [nextSession, sa.keycloakUserId, `sa_next_${randomUUID().slice(0, 6)}`],
    );
    const again = await loadSession(nextSession);
    assert.ok(again);
    assert.equal(again.state, "active");
    await ownerQuery(`DELETE FROM admin_auth_session WHERE session_id = $1`, [nextSession]);
  }

  // Operator without grants → 403 (fixture session; not interactive login)
  {
    const opId = `op-${randomUUID()}`;
    const opSession = await mintOperatorSessionForTests(
      { query },
      { keycloakUserId: opId, username: `op_${randomUUID().slice(0, 8)}` },
    );
    const handler = require("../pages/api/communications/registration-email-delivery.ts").default;
    const res = mockRes();
    await handler(mockReq(opSession), res);
    assert.equal(res.statusCode, 403);
  }

  await getAdminPool().end();
  console.log("d133-session-gates.integration.test.cjs: ok");
}

run().catch(async (err) => {
  console.error(err);
  try {
    await getAdminPool().end();
  } catch {
    /* ignore */
  }
  process.exit(1);
});
