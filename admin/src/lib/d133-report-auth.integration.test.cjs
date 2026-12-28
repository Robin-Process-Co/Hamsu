/**
 * D-133 authenticated authorization against production handlers.
 * Requires ADMIN_DB_URL + IDENTITY_DATABASE_URL (seeding) + IDENTITY_DATABASE_READ_URL (isolated disposable DBs).
 * Does not create a second super_admin or talk to Keycloak.
 */
const assert = require("assert");
const { randomUUID } = require("crypto");
const path = require("path");

if (!process.env.ADMIN_DB_URL || !process.env.IDENTITY_DATABASE_URL || !process.env.IDENTITY_DATABASE_READ_URL) {
  console.error(
    "d133-report-auth.integration.test.cjs: ADMIN_DB_URL, IDENTITY_DATABASE_URL and IDENTITY_DATABASE_READ_URL required",
  );
  process.exit(1);
}

// Disposable DB fixture mode — skips Admin IdP enablement probes in loadSession.
process.env.HAMSU_ADMIN_SESSION_TEST_FIXTURE = "1";
// Ensure ADMIN_SESSION_SECRET for any seal/open paths (sessions without tokens are fine).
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

process.env.ADMIN_PANEL_ORIGIN = "https://admin.example.test";

const { query, ensureAdminSchema, getAdminPool } = require("./admin-db.ts");
const { ownerQuery } = require("./test-fixtures/admin-owner-db.cjs");
const { loadSession, sessionCookieName } = require("./admin-auth-service.ts");
const { mintOperatorSessionForTests } = require("./test-fixtures/mint-operator-session.cjs");
const {
  grantPermission,
  revokePermission,
  REGISTRATION_EMAIL_DELIVERY_VIEW,
  SMTP_MANAGE,
} = require("./admin-rbac.ts");
const { listRegistrationEmailDeliveryAttempts } = require("./registration-email-delivery.ts");

// The identity provider is outside this test: only the accounts named here exist.
const idp = require("./admin-idp.ts");
const idpAccounts = new Map();
let idpSilent = false;
idp.findUserById = async (id) => {
  if (idpSilent) throw new Error("ADMIN_IDP_UNAVAILABLE");
  return idpAccounts.get(id) ?? null;
};
idp.findUserByUsername = async (username) => {
  if (idpSilent) throw new Error("ADMIN_IDP_UNAVAILABLE");
  return [...idpAccounts.values()].find((u) => u.username === username) ?? null;
};
const account = (id, enabled = true) => idpAccounts.set(id, { id, username: `name-${id}`, enabled });

const reportHandler = require("../pages/api/communications/registration-email-delivery.ts").default;
const grantsHandler = require("../pages/api/rbac/grants.ts").default;
const smtpHandler = require("../pages/api/communications/smtp.ts").default;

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

function mockReq({ sessionId, method = "GET", query = {}, body = {}, origin = process.env.ADMIN_PANEL_ORIGIN } = {}) {
  const cookie = sessionId
    ? `${sessionCookieName()}=${encodeURIComponent(sessionId)}`
    : "";
  return {
    method,
    query,
    body,
    headers: { ...(cookie ? { cookie } : {}), ...(origin && method !== "GET" ? { origin } : {}) },
    socket: { remoteAddress: "127.0.0.1" },
  };
}

async function resetAdminFixtures() {
  await ensureAdminSchema();
  await ownerQuery(`DELETE FROM admin_panel_audit`);
  await ownerQuery(`DELETE FROM admin_permission_grant`);
  await ownerQuery(`DELETE FROM admin_auth_session`);
  await ownerQuery(`DELETE FROM admin_super_admin_singleton`);
}

async function seedSuperAdmin() {
  const keycloakUserId = `sa-${randomUUID()}`;
  const username = `superadmin_${randomUUID().slice(0, 8)}`;
  await query(
    `INSERT INTO admin_super_admin_singleton (
       singleton_key, keycloak_user_id, username,
       password_changed_at, totp_verified_at, created_at, updated_at
     ) VALUES ('super_admin', $1, $2, NOW(), NOW(), NOW(), NOW())`,
    [keycloakUserId, username],
  );
  const sessionId = randomUUID();
  await query(
    `INSERT INTO admin_auth_session (
       session_id, keycloak_user_id, state, created_at, last_activity_at,
       absolute_expires_at, revoked_at, username, principal_kind
     ) VALUES ($1,$2,'active',NOW(),NOW(),NOW() + INTERVAL '12 hours',NULL,$3,'super_admin')`,
    [sessionId, keycloakUserId, username],
  );
  return { keycloakUserId, username, sessionId };
}

async function seedIdentityAttempt() {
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
    const attemptId = randomUUID();
    await pool.query(
      `INSERT INTO registration_email_delivery_attempt (
         attempt_id, challenge_id, registration_request_id, recipient_email,
         status, error_code, error_detail, attempted_at
       ) VALUES ($1,NULL,NULL,'d133-authz@example.test','smtp_unconfigured',
         'smtp_unconfigured','SMTP is not configured',NOW())`,
      [attemptId],
    );
    return attemptId;
  } finally {
    await pool.end();
  }
}

async function run() {
  await resetAdminFixtures();
  await seedIdentityAttempt();

  // --- 401 unauthenticated ---
  {
    const res = mockRes();
    await reportHandler(mockReq({}), res);
    assert.equal(res.statusCode, 401);
    assert.equal(res.body.code, "UNAUTHORIZED");
  }

  const sa = await seedSuperAdmin();
  const loadedSa = await loadSession(sa.sessionId);
  assert.ok(loadedSa);
  assert.equal(loadedSa.state, "active");

  // Operator without grants
  const opId = `op-${randomUUID()}`;
  account(opId);
  const opSession = await mintOperatorSessionForTests(
    { query },
    { keycloakUserId: opId, username: `operator_${randomUUID().slice(0, 8)}` },
  );
  assert.equal((await loadSession(opSession)).keycloakUserId, opId);

  // Track list invocations via thin wrapper counter on the module used by tests;
  // handler binds its own import — prove non-invocation via missing IDENTITY failure:
  // temporarily break IDENTITY_DATABASE_READ_URL for denied path.
  const savedIdentityUrl = process.env.IDENTITY_DATABASE_READ_URL;

  // --- 403 without permission; must not reach identity list ---
  // Reload handler+list with IDENTITY_DATABASE_READ_URL unset: if list ran, response would be 503.
  {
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
    const deniedHandler = require("../pages/api/communications/registration-email-delivery.ts")
      .default;
    const res = mockRes();
    await deniedHandler(mockReq({ sessionId: opSession }), res);
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.code, "FORBIDDEN");
    process.env.IDENTITY_DATABASE_READ_URL = savedIdentityUrl;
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

  // --- smtp:manage alone does not grant report ---
  {
    await grantPermission({
      actor: loadedSa,
      granteeKeycloakUserId: opId,
      permissionKey: SMTP_MANAGE,
      ipAddress: "127.0.0.1",
    });
    const res = mockRes();
    await reportHandler(mockReq({ sessionId: opSession }), res);
    assert.equal(res.statusCode, 403);

    const smtpRes = mockRes();
    await smtpHandler(mockReq({ sessionId: opSession, method: "GET" }), smtpRes);
    assert.equal(smtpRes.statusCode, 200);
  }

  // Revoke smtp grant to isolate report grant next
  {
    const { rows } = await query(
      `SELECT grant_id FROM admin_permission_grant
       WHERE grantee_keycloak_user_id = $1 AND permission_key = $2 AND revoked_at IS NULL`,
      [opId, SMTP_MANAGE],
    );
    await revokePermission({
      actor: loadedSa,
      grantId: rows[0].grant_id,
      ipAddress: "127.0.0.1",
    });
  }

  // --- Grant report via production grants handler ---
  {
    const res = mockRes();
    await grantsHandler(
      mockReq({
        sessionId: sa.sessionId,
        method: "POST",
        body: {
          permissionKey: REGISTRATION_EMAIL_DELIVERY_VIEW,
          granteeKeycloakUserId: opId,
        },
      }),
      res,
    );
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    assert.equal(res.body.grant.permissionKey, REGISTRATION_EMAIL_DELIVERY_VIEW);

    const { rows: audits } = await query(
      `SELECT action, status FROM admin_panel_audit
       WHERE action = 'admin.permission.grant' AND status = 'success'
       ORDER BY timestamp DESC LIMIT 1`,
    );
    assert.equal(audits.length, 1);
  }

  // --- Authorized 200 + expected fields ---
  {
    // Force new identity pool by ending previous if any — list creates pool lazily.
    const res = mockRes();
    await reportHandler(
      mockReq({ sessionId: opSession, query: { limit: "10", offset: "0" } }),
      res,
    );
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.ok(Array.isArray(res.body.items));
    assert.ok(res.body.total >= 1);
    const row = res.body.items[0];
    assert.equal(row.recipientEmail, "d133-authz@example.test");
    assert.ok(row.attemptedAt);
    assert.ok(row.status);
    assert.equal(Object.prototype.hasOwnProperty.call(row, "otp"), false);
    assert.equal(JSON.stringify(row).includes("password"), false);

    // Direct production list still works
    const page = await listRegistrationEmailDeliveryAttempts({ limit: 10, offset: 0 });
    assert.ok(page.total >= 1);
  }

  // --- report permission alone does not grant SMTP manage ---
  {
    const smtpRes = mockRes();
    await smtpHandler(mockReq({ sessionId: opSession, method: "GET" }), smtpRes);
    assert.equal(smtpRes.statusCode, 403);
    assert.equal(smtpRes.body.code, "FORBIDDEN");
  }

  // --- Operator cannot grant themselves anything ---
  {
    const res = mockRes();
    await grantsHandler(
      mockReq({
        sessionId: opSession,
        method: "POST",
        body: {
          permissionKey: REGISTRATION_EMAIL_DELIVERY_VIEW,
          granteeKeycloakUserId: `other-${randomUUID()}`,
        },
      }),
      res,
    );
    assert.equal(res.statusCode, 403);
  }

  // --- Revoke via production handler → subsequent report denied ---
  {
    const listRes = mockRes();
    await grantsHandler(mockReq({ sessionId: sa.sessionId, method: "GET" }), listRes);
    assert.equal(listRes.statusCode, 200);
    const grant = listRes.body.grants.find(
      (g) =>
        g.permissionKey === REGISTRATION_EMAIL_DELIVERY_VIEW &&
        g.granteeKeycloakUserId === opId,
    );
    assert.ok(grant);

    const rev = mockRes();
    await grantsHandler(
      mockReq({
        sessionId: sa.sessionId,
        method: "DELETE",
        body: { grantId: grant.grantId },
      }),
      rev,
    );
    assert.equal(rev.statusCode, 200, JSON.stringify(rev.body));

    const { rows: audits } = await query(
      `SELECT action, status FROM admin_panel_audit
       WHERE action = 'admin.permission.revoke' AND status = 'success'
       ORDER BY timestamp DESC LIMIT 1`,
    );
    assert.equal(audits.length, 1);

    const denied = mockRes();
    await reportHandler(mockReq({ sessionId: opSession }), denied);
    assert.equal(denied.statusCode, 403);
  }

  // Super admin still has day-one report access without explicit grant row
  {
    const res = mockRes();
    await reportHandler(mockReq({ sessionId: sa.sessionId }), res);
    assert.equal(res.statusCode, 200);
  }

  // Both independent grants on one operator, then revoke only the report.
  {
    const bothId = `both-${randomUUID()}`;
    const bothSession = await mintOperatorSessionForTests(
      { query },
      { keycloakUserId: bothId, username: `both_${randomUUID().slice(0, 8)}` },
    );
    await grantPermission({
      actor: loadedSa,
      granteeKeycloakUserId: bothId,
      permissionKey: SMTP_MANAGE,
      ipAddress: "127.0.0.1",
    });
    await grantPermission({
      actor: loadedSa,
      granteeKeycloakUserId: bothId,
      permissionKey: REGISTRATION_EMAIL_DELIVERY_VIEW,
      ipAddress: "127.0.0.1",
    });
    const reportRes = mockRes();
    await reportHandler(mockReq({ sessionId: bothSession }), reportRes);
    assert.equal(reportRes.statusCode, 200, JSON.stringify(reportRes.body));
    const smtpRes = mockRes();
    await smtpHandler(mockReq({ sessionId: bothSession, method: "GET" }), smtpRes);
    assert.equal(smtpRes.statusCode, 200);
    const { rows } = await query(
      `SELECT grant_id FROM admin_permission_grant
       WHERE grantee_keycloak_user_id = $1 AND permission_key = $2 AND revoked_at IS NULL`,
      [bothId, REGISTRATION_EMAIL_DELIVERY_VIEW],
    );
    const rev = mockRes();
    await grantsHandler(
      mockReq({
        sessionId: sa.sessionId,
        method: "DELETE",
        body: { grantId: rows[0].grant_id },
      }),
      rev,
    );
    assert.equal(rev.statusCode, 200);
    const deniedReport = mockRes();
    await reportHandler(mockReq({ sessionId: bothSession }), deniedReport);
    assert.equal(deniedReport.statusCode, 403);
    const smtpStill = mockRes();
    await smtpHandler(mockReq({ sessionId: bothSession, method: "GET" }), smtpStill);
    assert.equal(smtpStill.statusCode, 200);
  }

  // --- The grant interface: who may be named, from where, and one active grant per key ---
  {
    const send = async (input) => {
      const res = mockRes();
      await grantsHandler(mockReq({ sessionId: sa.sessionId, method: "POST", ...input }), res);
      return [res.statusCode, res.body.code ?? "OK"];
    };
    const active = async (grantee) =>
      (await query(`SELECT grant_id FROM admin_permission_grant WHERE grantee_keycloak_user_id = $1 AND revoked_at IS NULL`, [grantee])).rows;
    const target = `target-${randomUUID()}`;
    const disabled = `disabled-${randomUUID()}`;
    const missing = `missing-${randomUUID()}`;
    account(target);
    account(disabled, false);
    account(sa.keycloakUserId);
    const body = { permissionKey: SMTP_MANAGE, granteeKeycloakUserId: target };
    await ownerQuery(`DELETE FROM admin_panel_audit`);

    assert.deepEqual(await send({ body, origin: null }), [403, "ORIGIN_REJECTED"]);
    assert.deepEqual(await send({ body, origin: "https://other.example.test" }), [403, "ORIGIN_REJECTED"]);
    assert.deepEqual(await send({ body: { ...body, granteeKeycloakUserId: missing } }), [404, "USER_NOT_FOUND"]);
    assert.deepEqual(await send({ body: { ...body, granteeKeycloakUserId: disabled } }), [400, "ACCOUNT_DISABLED"]);
    assert.deepEqual(await send({ body: { ...body, granteeKeycloakUserId: sa.keycloakUserId } }), [400, "CANNOT_GRANT_SELF"]);
    assert.deepEqual(await send({ body: { ...body, permissionKey: "free text of the caller" } }), [400, "PERMISSION_NOT_GRANTABLE"]);
    idpSilent = true;
    assert.deepEqual(await send({ body }), [503, "IDENTITY_UNAVAILABLE"]);
    idpSilent = false;
    for (const id of [target, disabled, missing, sa.keycloakUserId]) assert.equal((await active(id)).length, 0, "a refusal stores no grant");

    const { rows: denied } = await query(
      `SELECT admin_actor_id, action, status, detail FROM admin_panel_audit WHERE action LIKE 'admin.permission.%' ORDER BY timestamp`,
    );
    assert.deepEqual(denied.map((r) => r.detail.reason),
      ["ORIGIN_REJECTED", "ORIGIN_REJECTED", "USER_NOT_FOUND", "ACCOUNT_DISABLED", "CANNOT_GRANT_SELF", "PERMISSION_NOT_GRANTABLE", "IDENTITY_UNAVAILABLE"]);
    assert.ok(denied.every((r) => r.status === "denied" && r.action === "admin.permission.grant" && r.admin_actor_id === sa.keycloakUserId));
    assert.ok(!JSON.stringify(denied).includes("free text"), "a key of unknown origin is not copied into the record");

    // Sent at the same moment, one is stored and the others are told so.
    const together = await Promise.all(Array.from({ length: 6 }, () => send({ body })));
    assert.equal(together.filter(([status]) => status === 201).length, 1);
    assert.equal(together.filter(([, code]) => code === "GRANT_ALREADY_ACTIVE").length, 5);
    assert.equal((await active(target)).length, 1);

    // A second row stored before this rule existed does not survive the revocation.
    await query(
      `INSERT INTO admin_permission_grant (grant_id, grantee_keycloak_user_id, permission_key, granted_by_keycloak_user_id, granted_at)
       VALUES ($1,$2,$3,$4,NOW())`,
      [randomUUID(), target, SMTP_MANAGE, sa.keycloakUserId],
    );
    const other = `other-${randomUUID()}`;
    account(other);
    assert.deepEqual(await send({ body: { permissionKey: SMTP_MANAGE, granteeUsername: `name-${other}` } }), [201, "OK"]);
    const [{ grant_id: grantId }] = await active(target);
    assert.deepEqual(await send({ method: "DELETE", body: { grantId }, origin: null }), [403, "ORIGIN_REJECTED"]);
    assert.equal((await active(target)).length, 2);
    assert.deepEqual(await send({ method: "DELETE", body: { grantId } }), [200, "OK"]);
    assert.equal((await active(target)).length, 0);
    assert.equal((await active(other)).length, 1, "the same permission of another account is untouched");
    assert.deepEqual(await send({ method: "DELETE", body: { grantId } }), [404, "GRANT_NOT_FOUND"]);
    assert.deepEqual(await send({ method: "DELETE", body: { grantId: "not-an-id" } }), [404, "GRANT_NOT_FOUND"]);

    const last = async () =>
      (await query(`SELECT action, status, detail FROM admin_panel_audit WHERE action LIKE 'admin.permission.%' ORDER BY timestamp DESC LIMIT 1`)).rows[0];
    const gone = randomUUID();
    assert.deepEqual(await send({ method: "DELETE", body: { grantId: gone } }), [404, "GRANT_NOT_FOUND"]);
    assert.deepEqual(await last(), { action: "admin.permission.revoke", status: "denied", detail: { reason: "GRANT_NOT_FOUND", grantId: gone } });
    const { rows: revoked } = await query(
      `SELECT detail FROM admin_panel_audit WHERE action = 'admin.permission.revoke' AND status = 'success' ORDER BY timestamp DESC LIMIT 1`);
    assert.equal(revoked[0].detail.revokedGrantIds.length, 2);
    // An operator whom the identity provider does not confirm changes nothing, and the attempt is recorded.
    const auth = require("./admin-auth-service.ts");
    const standing = auth.operatorStanding;
    auth.operatorStanding = async () => "unknown";
    assert.deepEqual(await send({ body }), [503, "IDENTITY_UNAVAILABLE"]);
    auth.operatorStanding = standing;
    assert.equal((await last()).detail.reason, "operator_not_confirmed");
    assert.equal((await active(target)).length, 0);

    // The list hides nothing: a grant that is not shown cannot be revoked.
    await query(
      `INSERT INTO admin_permission_grant (grant_id, grantee_keycloak_user_id, permission_key, granted_by_keycloak_user_id, granted_at)
       SELECT gen_random_uuid(), 'many-' || n, $1, $2, NOW() FROM generate_series(1, 250) n`,
      [SMTP_MANAGE, sa.keycloakUserId],
    );
    const list = mockRes();
    await grantsHandler(mockReq({ sessionId: sa.sessionId }), list);
    assert.equal(list.body.grants.filter((g) => g.granteeKeycloakUserId.startsWith("many-")).length, 250);
  }

  // Only one super_admin row
  {
    const { rows } = await query(
      `SELECT COUNT(*)::text AS c FROM admin_super_admin_singleton WHERE singleton_key='super_admin'`,
    );
    assert.equal(Number(rows[0].c), 1);
  }

  await getAdminPool().end();
  console.log("d133-report-auth.integration.test.cjs: ok");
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
