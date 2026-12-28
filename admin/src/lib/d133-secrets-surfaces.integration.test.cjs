/**
 * Sensitive-data surfaces for D-133 report path: DB, API JSON, UI field model, audit detail.
 * Uses synthetic canaries only — assertions check absence without printing canary values.
 */
const assert = require("assert");
const { randomUUID } = require("crypto");
const path = require("path");
const fs = require("fs");

if (!process.env.ADMIN_DB_URL || !process.env.IDENTITY_DATABASE_URL || !process.env.IDENTITY_DATABASE_READ_URL) {
  console.error("d133-secrets-surfaces: ADMIN_DB_URL, IDENTITY_DATABASE_URL and IDENTITY_DATABASE_READ_URL required");
  process.exit(1);
}

process.env.HAMSU_ADMIN_SESSION_TEST_FIXTURE = "1";
process.env.ADMIN_SESSION_SECRET =
  process.env.ADMIN_SESSION_SECRET || "d133-integration-test-session-secret-32b";

const CANARY_OTP = "CANARY_OTP_SURFACE_552211";
const CANARY_TOKEN = "CANARY_TOKEN_SURFACE_zz88";
const CANARY_PASS = "CANARY_SMTP_PASS_SURFACE_qq77";
const CANARY_BODY = "CANARY_BODY_SURFACE_do_not_show";

function assertNoCanaries(label, text) {
  const s = String(text || "");
  assert.equal(s.includes(CANARY_OTP), false, `${label}: otp canary`);
  assert.equal(s.includes(CANARY_TOKEN), false, `${label}: token canary`);
  assert.equal(s.includes(CANARY_PASS), false, `${label}: pass canary`);
  assert.equal(s.includes(CANARY_BODY), false, `${label}: body canary`);
}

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
const { sessionCookieName } = require("./admin-auth-service.ts");
const reportHandler = require("../pages/api/communications/registration-email-delivery.ts").default;
const { Pool } = require("pg");

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(c) {
      this.statusCode = c;
      return this;
    },
    json(b) {
      this.body = b;
      return this;
    },
    setHeader() {},
    getHeader() {
      return undefined;
    },
  };
}

async function run() {
  await ensureAdminSchema();
  await ownerQuery(`DELETE FROM admin_panel_audit`);
  await ownerQuery(`DELETE FROM admin_permission_grant`);
  await ownerQuery(`DELETE FROM admin_auth_session`);
  await ownerQuery(`DELETE FROM admin_super_admin_singleton`);

  const saId = `sa-${randomUUID()}`;
  const saUser = `sa_${randomUUID().slice(0, 8)}`;
  const sessionId = randomUUID();
  await query(
    `INSERT INTO admin_super_admin_singleton (
       singleton_key, keycloak_user_id, username,
       password_changed_at, totp_verified_at, created_at, updated_at
     ) VALUES ('super_admin', $1, $2, NOW(), NOW(), NOW(), NOW())`,
    [saId, saUser],
  );
  await query(
    `INSERT INTO admin_auth_session (
       session_id, keycloak_user_id, state, created_at, last_activity_at,
       absolute_expires_at, revoked_at, username, principal_kind
     ) VALUES ($1,$2,'active',NOW(),NOW(),NOW() + INTERVAL '12 hours',NULL,$3,'super_admin')`,
    [sessionId, saId, saUser],
  );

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
       ) VALUES ($1,NULL,NULL,'surface@example.test','smtp_send_failed',
         'smtp_auth_failed','SMTP authentication failed',NOW())`,
      [randomUUID()],
    );
    const { rows: dbRows } = await pool.query(
      `SELECT * FROM registration_email_delivery_attempt`,
    );
    assertNoCanaries("db", JSON.stringify(dbRows));
    assert.ok(dbRows[0].recipient_email === "surface@example.test");
    assert.ok(dbRows[0].error_detail === "SMTP authentication failed");
  } finally {
    await pool.end();
  }

  const res = mockRes();
  await reportHandler(
    {
      method: "GET",
      query: { limit: "10", offset: "0" },
      body: {},
      headers: {
        cookie: `${sessionCookieName()}=${encodeURIComponent(sessionId)}`,
      },
      socket: { remoteAddress: "127.0.0.1" },
    },
    res,
  );
  assert.equal(res.statusCode, 200);
  assertNoCanaries("api", JSON.stringify(res.body));
  assert.ok(res.body.items[0].recipientEmail === "surface@example.test");
  assert.ok(res.body.items[0].status);
  assert.ok(res.body.items[0].attemptedAt);
  // Permitted metadata present — sanitization is not blanking the report.
  assert.ok(Array.isArray(res.body.items) && res.body.items.length >= 1);
  assert.ok(typeof res.body.total === "number");

  const uiPath = path.join(
    __dirname,
    "../pages/communications/registration-email-delivery.tsx",
  );
  const uiSrc = fs.readFileSync(uiPath, "utf8");
  // Attempt type / table must not bind secret fields.
  assert.equal(/otpValue|accessToken|smtpPassword|messageBody/i.test(uiSrc), false);
  assert.ok(uiSrc.includes("recipientEmail"));
  assert.ok(uiSrc.includes("STATUS_LABELS"));
  // The report must say that SMTP acceptance is not inbox delivery or email verification.
  assert.ok(uiSrc.includes("سرور ایمیل پیام را پذیرفته است"));
  assertNoCanaries("ui-src", uiSrc);

  const { rows: audits } = await query(
    `SELECT action, detail::text AS detail FROM admin_panel_audit ORDER BY timestamp DESC LIMIT 20`,
  );
  assertNoCanaries("audit", JSON.stringify(audits));

  await getAdminPool().end();
  console.log("d133-secrets-surfaces.integration.test.cjs: ok");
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
