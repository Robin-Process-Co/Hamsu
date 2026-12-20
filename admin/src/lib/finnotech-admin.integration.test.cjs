/**
 * Isolated Finnotech authorization integration.
 * Requires ADMIN_DB_URL for a disposable Admin database.
 * Sets HAMSU_ADMIN_SESSION_TEST_FIXTURE=1. Refuses production NODE_ENV.
 */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { randomUUID } = require("crypto");

if (!process.env.ADMIN_DB_URL) {
  console.error("finnotech-admin.integration: ADMIN_DB_URL required");
  process.exit(1);
}
if (String(process.env.NODE_ENV || "").toLowerCase() === "production") {
  console.error("finnotech-admin.integration: refused under NODE_ENV=production");
  process.exit(1);
}

process.env.HAMSU_ADMIN_SESSION_TEST_FIXTURE = "1";
process.env.HAMSU_APP_ENV = process.env.HAMSU_APP_ENV || "test";
process.env.ADMIN_PANEL_ORIGIN = process.env.ADMIN_PANEL_ORIGIN || "https://admin.iso.test";
process.env.ADMIN_SESSION_SECRET =
  process.env.ADMIN_SESSION_SECRET || "finnotech-integration-test-session-secret";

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
const { loadSession, sessionCookieName } = require("./admin-auth-service.ts");
const { grantPermission, revokePermission } = require("./admin-rbac.ts");
const { mintOperatorSessionForTests } = require("./test-fixtures/mint-operator-session.cjs");
const settings = require("./finnotech-settings.ts");
const finnotechHandler = require("../pages/api/system/finnotech.ts").default;
const checkHandler = require("../pages/api/system/finnotech/check.ts").default;
const smtpHandler = require("../pages/api/communications/smtp.ts").default;
const reportHandler = require("../pages/api/communications/registration-email-delivery.ts").default;
const meHandler = require("../pages/api/auth/me.ts").default;
const http = require("./http.ts");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hamsu-finnotech-auth-"));
const settingsPath = path.join(dir, "settings.json");
const secretPath = path.join(dir, "client-secret");
process.env.FINNOTECH_SETTINGS_PATH = settingsPath;
process.env.FINNOTECH_CLIENT_SECRET_PATH = secretPath;
settings.setFinnotechAuditWriter(async () => {});

const emptyServices = {
  shahkar: false,
  smsOtp: false,
  visualKyc: false,
  companyInfo: false,
  boardMembers: false,
  authorizedSignatories: false,
  membershipMatch: false,
  identificationInquiry: false,
  ocr: false,
};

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

function mockReq(sessionId, method, extra = {}) {
  const cookie = sessionId ? `${sessionCookieName()}=${encodeURIComponent(sessionId)}` : "";
  return {
    method,
    query: extra.query || {},
    body: extra.body || {},
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(extra.headers || {}),
    },
    socket: { remoteAddress: "127.0.0.1", encrypted: extra.encrypted === true },
  };
}

async function seedSuperAdmin() {
  const keycloakUserId = `sa-${randomUUID()}`;
  const username = `sa_${randomUUID().slice(0, 8)}`;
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
       absolute_expires_at, revoked_at, username
     ) VALUES ($1,$2,'active',NOW(),NOW(),NOW() + INTERVAL '12 hours',NULL,$3)`,
    [sessionId, keycloakUserId, username],
  );
  return {
    sessionId,
    keycloakUserId,
    username,
    session: {
      sessionId,
      keycloakUserId,
      username,
      state: "active",
      accessToken: null,
    },
  };
}

async function resetDb() {
  await query(`DELETE FROM admin_panel_audit`);
  await query(`DELETE FROM admin_permission_grant`);
  await query(`DELETE FROM admin_auth_session`);
  await query(`DELETE FROM admin_super_admin_singleton`);
}

async function call(handler, sessionId, method, extra) {
  const res = mockRes();
  await handler(mockReq(sessionId, method, extra), res);
  return res;
}

(async () => {
  await ensureAdminSchema();
  await resetDb();

  const cookieSource = fs.readFileSync(path.join(__dirname, "http.ts"), "utf8");
  assert.equal(cookieSource.includes("SameSite=Lax"), true);
  assert.equal(typeof http.setSessionCookie, "function");

  {
    const res = await call(finnotechHandler, undefined, "GET");
    assert.equal(res.statusCode, 401);
  }
  {
    const res = await call(finnotechHandler, "not-a-uuid", "GET");
    assert.equal(res.statusCode, 401);
  }
  {
    const res = await call(checkHandler, undefined, "POST", {
      headers: { "x-forwarded-proto": "https" },
      body: { scope: "facility:shahkar:get" },
    });
    assert.equal(res.statusCode, 401);
  }

  const sa = await seedSuperAdmin();
  {
    const res = await call(finnotechHandler, sa.sessionId, "GET");
    assert.equal(res.statusCode, 200);
    assert.equal(Object.prototype.hasOwnProperty.call(res.body, "secret"), false);
    assert.equal(res.body.credentialCheck, "unknown");
    assert.equal(res.body.entitled, "unknown");
    assert.equal(res.body.operational, "unknown");
  }
  {
    const res = await call(finnotechHandler, sa.sessionId, "PUT", {
      body: {
        clientId: "client-one",
        nid: "0012345678",
        environment: "sandbox",
        secret: "synth-secret-one",
        services: emptyServices,
      },
    });
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.code, "SECURE_CHANNEL_REQUIRED");
  }
  {
    const rejected = await call(finnotechHandler, sa.sessionId, "PUT", {
      headers: { "x-forwarded-proto": "https", origin: "https://evil.example" },
      body: {
        clientId: "client-one",
        nid: "0012345678",
        environment: "sandbox",
        host: "https://sandboxapi.finnotech.ir",
        secret: "synth-secret-one",
        smsFrom: "3000",
        services: emptyServices,
      },
    });
    assert.equal(rejected.statusCode, 403);
    assert.equal(rejected.body.code, "CSRF_REJECTED");
    const missingOrigin = await call(finnotechHandler, sa.sessionId, "PUT", {
      headers: { "x-forwarded-proto": "https" },
      body: {
        clientId: "client-one",
        nid: "0012345678",
        environment: "sandbox",
        secret: "synth-secret-one",
        services: emptyServices,
      },
    });
    assert.equal(missingOrigin.statusCode, 403);
    assert.equal(missingOrigin.body.code, "CSRF_REJECTED");
    const afterCsrf = await call(finnotechHandler, sa.sessionId, "GET");
    assert.equal(afterCsrf.statusCode, 200);
    assert.equal(afterCsrf.body.secretConfigured, false);
    const res = await call(finnotechHandler, sa.sessionId, "PUT", {
      headers: { "x-forwarded-proto": "https", origin: "https://admin.iso.test" },
      body: {
        clientId: "client-one",
        nid: "0012345678",
        environment: "sandbox",
        host: "https://sandboxapi.finnotech.ir",
        secret: "synth-secret-one",
        smsFrom: "3000",
        services: emptyServices,
      },
    });
    assert.equal(res.statusCode, 200);
    assert.equal(JSON.stringify(res.body).includes("synth-secret-one"), false);
    assert.equal(res.body.secretConfigured, true);
    assert.equal(res.body.configured, true);
    assert.equal(res.body.credentialCheck, "unknown");
    assert.equal(res.body.operational, "unknown");
  }

  const operatorId = `op-${randomUUID()}`;
  const operatorSession = await mintOperatorSessionForTests(
    { query },
    { keycloakUserId: operatorId, username: "synth-operator" },
  );
  {
    const res = await call(finnotechHandler, operatorSession, "GET");
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.code, "FORBIDDEN");
  }
  {
    const smtpOnly = await grantPermission({
      actor: sa.session,
      granteeKeycloakUserId: operatorId,
      permissionKey: "smtp:manage",
    });
    const fin = await call(finnotechHandler, operatorSession, "GET");
    assert.equal(fin.statusCode, 403);
    const smtp = await call(smtpHandler, operatorSession, "GET");
    assert.equal(smtp.statusCode, 200);
    await revokePermission({ actor: sa.session, grantId: smtpOnly.grantId });
  }
  {
    const reportOnly = await grantPermission({
      actor: sa.session,
      granteeKeycloakUserId: operatorId,
      permissionKey: "registration_email_delivery:view",
    });
    const fin = await call(finnotechHandler, operatorSession, "GET");
    assert.equal(fin.statusCode, 403);
    await revokePermission({ actor: sa.session, grantId: reportOnly.grantId });
  }
  {
    const kycGrant = await query(
      `INSERT INTO admin_permission_grant (
         grant_id, grantee_keycloak_user_id, permission_key,
         granted_by_keycloak_user_id, granted_at, revoked_at
       ) VALUES ($1,$2,'kyc:decide',$3,NOW(),NULL)
       RETURNING grant_id`,
      [randomUUID(), operatorId, sa.keycloakUserId],
    );
    const fin = await call(finnotechHandler, operatorSession, "GET");
    assert.equal(fin.statusCode, 403);
    await query(`UPDATE admin_permission_grant SET revoked_at = NOW() WHERE grant_id = $1`, [
      kycGrant.rows[0].grant_id,
    ]);
  }

  const granted = await grantPermission({
    actor: sa.session,
    granteeKeycloakUserId: operatorId,
    permissionKey: "finnotech:manage",
  });
  {
    const res = await call(finnotechHandler, operatorSession, "GET");
    assert.equal(res.statusCode, 200);
    const smtp = await call(smtpHandler, operatorSession, "GET");
    assert.equal(smtp.statusCode, 403);
    const report = await call(reportHandler, operatorSession, "GET");
    assert.equal(report.statusCode, 403);
    const me = await call(meHandler, operatorSession, "GET");
    assert.equal(me.statusCode, 200);
    assert.equal(me.body.permissions.includes("finnotech:manage"), true);
    assert.equal(me.body.permissions.includes("smtp:manage"), false);
    assert.equal(me.body.permissions.includes("kyc:decide"), false);
  }

  await revokePermission({ actor: sa.session, grantId: granted.grantId });
  {
    const res = await call(finnotechHandler, operatorSession, "GET");
    assert.equal(res.statusCode, 403);
  }

  {
    await query(
      `UPDATE admin_auth_session SET absolute_expires_at = NOW() - INTERVAL '1 minute' WHERE session_id = $1`,
      [sa.sessionId],
    );
    assert.equal(await loadSession(sa.sessionId), null);
    const res = await call(finnotechHandler, sa.sessionId, "GET");
    assert.equal(res.statusCode, 401);
  }

  await resetDb();
  const sa2 = await seedSuperAdmin();
  {
    await query(`UPDATE admin_auth_session SET revoked_at = NOW() WHERE session_id = $1`, [
      sa2.sessionId,
    ]);
    const res = await call(finnotechHandler, sa2.sessionId, "GET");
    assert.equal(res.statusCode, 401);
  }

  await resetDb();
  const sa3 = await seedSuperAdmin();
  await getAdminPool().query(`ALTER TABLE admin_permission_grant RENAME TO admin_permission_grant_iso`);
  await getAdminPool().query(
    `CREATE VIEW admin_permission_grant AS SELECT * FROM admin_permission_grant_iso WHERE (1 / 0) = 1`,
  );
  try {
    const res = await call(finnotechHandler, sa3.sessionId, "GET");
    assert.equal(res.statusCode, 503);
    assert.equal(res.body.code, "PERMISSION_LOOKUP_FAILED");
    const me = await call(meHandler, sa3.sessionId, "GET");
    assert.equal(me.statusCode, 503);
    assert.equal(me.body.code, "PERMISSION_LOOKUP_FAILED");
  } finally {
    await getAdminPool().query(`DROP VIEW IF EXISTS admin_permission_grant`);
    await getAdminPool().query(
      `ALTER TABLE admin_permission_grant_iso RENAME TO admin_permission_grant`,
    );
  }

  const crossSite = await call(finnotechHandler, undefined, "PUT", {
    headers: {
      "x-forwarded-proto": "https",
      origin: "https://evil.example",
    },
    body: { clientId: "stolen", environment: "sandbox", services: emptyServices },
  });
  assert.equal(crossSite.statusCode, 401);

  await resetDb();
  const sa4 = await seedSuperAdmin();
  const before = await call(finnotechHandler, sa4.sessionId, "GET");
  const csrfCheck = await call(checkHandler, sa4.sessionId, "POST", {
    headers: { "x-forwarded-proto": "https", origin: "https://evil.example" },
    body: { scope: "facility:shahkar:get" },
  });
  assert.equal(csrfCheck.statusCode, 403);
  assert.equal(csrfCheck.body.code, "CSRF_REJECTED");
  const after = await call(finnotechHandler, sa4.sessionId, "GET");
  assert.equal(after.body.configVersion, before.body.configVersion);
  assert.equal(after.body.secretConfigured, before.body.secretConfigured);

  settings.setFinnotechAuditWriter(null);
  fs.rmSync(dir, { recursive: true, force: true });
  await getAdminPool().end();
  console.log("finnotech-admin.integration.test.cjs: ok");
})().catch(async (err) => {
  console.error(err);
  try {
    await getAdminPool().end();
  } catch {
    /* ignore */
  }
  process.exit(1);
});
