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
const { ownerQuery } = require("./test-fixtures/admin-owner-db.cjs");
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

const { startFakeVault } = require("./test-fixtures/fake-vault.cjs");
const tokenHandler = require("../pages/api/system/finnotech/token.ts").default;
const historyHandler = require("../pages/api/system/finnotech/history.ts").default;
const rollbackHandler = require("../pages/api/system/finnotech/rollback.ts").default;
let vault;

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
       absolute_expires_at, revoked_at, username, principal_kind
     ) VALUES ($1,$2,'active',NOW(),NOW(),NOW() + INTERVAL '12 hours',NULL,$3,'super_admin')`,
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
  await ownerQuery(`DELETE FROM admin_panel_audit`);
  await ownerQuery(`DELETE FROM admin_permission_grant`);
  await ownerQuery(`DELETE FROM admin_auth_session`);
  await ownerQuery(`DELETE FROM admin_super_admin_singleton`);
}

async function call(handler, sessionId, method, extra) {
  const res = mockRes();
  await handler(mockReq(sessionId, method, extra), res);
  return res;
}

(async () => {
  vault = await startFakeVault();
  settings.resetFinnotechVaultClient();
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
    assert.equal(vault.get("test/main/finnotech/config").clientSecret, "synth-secret-one");
    const https = { headers: { "x-forwarded-proto": "https", origin: "https://admin.iso.test" } };
    // Replacement without confirmation is refused; with it, a new Vault version is written.
    const unconfirmed = await call(finnotechHandler, sa.sessionId, "PUT", {
      ...https,
      body: { clientId: "client-one", environment: "sandbox", secret: "synth-secret-two", services: emptyServices, configVersion: res.body.configVersion },
    });
    assert.equal(unconfirmed.statusCode, 409);
    assert.equal(unconfirmed.body.code, "FINNOTECH_REPLACE_CONFIRMATION_REQUIRED");
    const confirmed = await call(finnotechHandler, sa.sessionId, "PUT", {
      ...https,
      body: {
        clientId: "client-one",
        environment: "sandbox",
        secret: "synth-secret-two",
        accessToken: "synth-access-token-one",
        services: emptyServices,
        configVersion: res.body.configVersion,
        replaceCredentials: true,
      },
    });
    assert.equal(confirmed.statusCode, 200);
    assert.equal(JSON.stringify(confirmed.body).includes("synth-secret-two"), false);
    assert.equal(JSON.stringify(confirmed.body).includes("synth-access-token-one"), false);
    const stale = await call(finnotechHandler, sa.sessionId, "PUT", {
      ...https,
      body: { clientId: "client-one", environment: "sandbox", services: emptyServices, configVersion: res.body.configVersion },
    });
    assert.equal(stale.statusCode, 409);
    assert.equal(stale.body.code, "FINNOTECH_UPDATE_CONFLICT");
    const validity = await call(tokenHandler, sa.sessionId, "POST", { ...https, body: { action: "validate" } });
    assert.equal(validity.statusCode, 200);
    assert.equal(validity.body.present, true);
    assert.equal(JSON.stringify(validity.body).includes("synth-access-token-one"), false);
    const refresh = await call(tokenHandler, sa.sessionId, "POST", { ...https, body: { action: "refresh" } });
    assert.equal(refresh.statusCode, 422);
    assert.equal(refresh.body.code, "FINNOTECH_REFRESH_UNAPPROVED");
    const tokenCsrf = await call(tokenHandler, sa.sessionId, "POST", {
      headers: { "x-forwarded-proto": "https", origin: "https://evil.example" },
      body: { action: "validate" },
    });
    assert.equal(tokenCsrf.statusCode, 403);
    const history = await call(historyHandler, sa.sessionId, "GET");
    assert.equal(history.statusCode, 200);
    assert.equal(history.body.versions.length, 2);
    assert.equal(JSON.stringify(history.body).includes("synth-secret"), false);
    // Super Admin holds audit:view: the audit trail is listed without values.
    assert.equal(Array.isArray(history.body.audit), true);
    assert.equal(history.body.audit.some((row) => row.action === "admin.finnotech.replace"), true);
    assert.equal(JSON.stringify(history.body.audit).includes("synth-"), false);
    const rollback = await call(rollbackHandler, sa.sessionId, "POST", {
      ...https,
      body: { version: 1, configVersion: confirmed.body.configVersion },
    });
    assert.equal(rollback.statusCode, 200);
    assert.equal(vault.get("test/main/finnotech/config").clientSecret, "synth-secret-one");
    assert.equal(vault.version("test/main/finnotech/config"), 3);
    // Vault outage: 503 with a Persian message, other Admin routes unaffected.
    vault.setDown(true);
    const outage = await call(finnotechHandler, sa.sessionId, "GET");
    assert.equal(outage.statusCode, 503);
    assert.equal(outage.body.code, "VAULT_UNAVAILABLE");
    const meDuringOutage = await call(meHandler, sa.sessionId, "GET");
    assert.equal(meDuringOutage.statusCode, 200);
    vault.setDown(false);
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
    // Every Finnotech route refuses an operator without finnotech:manage, before any Vault access.
    const writesBefore = vault.writes.length;
    const https = { headers: { "x-forwarded-proto": "https", origin: "https://admin.iso.test" } };
    for (const [handler, method, body] of [
      [tokenHandler, "POST", { action: "validate" }],
      [tokenHandler, "POST", { action: "refresh" }],
      [historyHandler, "GET", undefined],
      [rollbackHandler, "POST", { version: 1, configVersion: 2 }],
      [checkHandler, "POST", { scope: "kyb:company-info:get" }],
    ]) {
      const denied = await call(handler, operatorSession, method, { ...https, body });
      assert.equal(denied.statusCode, 403);
      assert.equal(JSON.stringify(denied.body).includes("synth-secret"), false);
    }
    assert.equal(vault.writes.length, writesBefore);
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
  await ownerQuery(`ALTER TABLE admin_permission_grant RENAME TO admin_permission_grant_iso`);
  await ownerQuery(
    `CREATE VIEW admin_permission_grant AS SELECT * FROM admin_permission_grant_iso WHERE (1 / 0) = 1; GRANT SELECT ON admin_permission_grant TO PUBLIC`,
  );
  try {
    const res = await call(finnotechHandler, sa3.sessionId, "GET");
    assert.equal(res.statusCode, 503);
    assert.equal(res.body.code, "PERMISSION_LOOKUP_FAILED");
    const me = await call(meHandler, sa3.sessionId, "GET");
    assert.equal(me.statusCode, 503);
    assert.equal(me.body.code, "PERMISSION_LOOKUP_FAILED");
  } finally {
    await ownerQuery(`DROP VIEW IF EXISTS admin_permission_grant`);
    await ownerQuery(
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
  await vault.close();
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
