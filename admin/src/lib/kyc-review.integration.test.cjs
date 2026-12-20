/**
 * D-141 / D-144 Admin KYC queue, case workspace, preliminary review and final decision.
 * Requires disposable ADMIN_DB_URL, IDENTITY_DATABASE_URL, IDENTITY_DATABASE_READ_URL.
 * Identity command and Admin IdP token endpoints are faked; no live IdP or provider.
 */
const assert = require("assert");
const { randomUUID } = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

if (!process.env.ADMIN_DB_URL || !process.env.IDENTITY_DATABASE_URL || !process.env.IDENTITY_DATABASE_READ_URL) {
  console.error("kyc-review.integration.test.cjs: ADMIN_DB_URL, IDENTITY_DATABASE_URL, IDENTITY_DATABASE_READ_URL required");
  process.exit(1);
}

process.env.HAMSU_ADMIN_SESSION_TEST_FIXTURE = "1";
process.env.ADMIN_SESSION_SECRET = process.env.ADMIN_SESSION_SECRET || "d133-integration-test-session-secret-32b";
process.env.ADMIN_PANEL_ORIGIN = "https://admin.example.test";
process.env.ADMIN_OIDC_ISSUER = "http://keycloak-admin:8080/realms/hamsu-admin";
process.env.IDENTITY_SUPPORT_API_BASE = "http://identity-service:3001";

const { register } = require("ts-node");
register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});

const { query, ensureAdminSchema, getAdminPool } = require("./admin-db.ts");
const { sessionCookieName } = require("./admin-auth-service.ts");
const { mintOperatorSessionForTests } = require("./test-fixtures/mint-operator-session.cjs");
const { closeIdentityReadPoolForTests } = require("./identity-read-db.ts");

const queuesHandler = require("../pages/api/identity/kyc/queues.ts").default;
const caseHandler = require("../pages/api/identity/kyc/cases/[caseId].ts").default;
const requestInfoHandler = require("../pages/api/identity/kyc/cases/[caseId]/request-missing-information.ts").default;
const decisionHandler = require("../pages/api/identity/kyc/cases/[caseId]/decision.ts").default;
const supportProxy = require("../pages/api/support/[...path].ts").default;

const COMMAND_SECRET = "synthetic-command-client-secret-88";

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

function mockReq({ sessionId, method = "GET", query = {}, body = {}, headers = {}, origin = true } = {}) {
  const cookie = sessionId ? `${sessionCookieName()}=${encodeURIComponent(sessionId)}` : "";
  return {
    method,
    query,
    body,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(origin && method !== "GET" ? { origin: "https://admin.example.test", "sec-fetch-site": "same-origin" } : {}),
      ...headers,
    },
    socket: { remoteAddress: "127.0.0.1" },
  };
}

function fakeJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url");
  return `${header}.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.sig`;
}

const identityCalls = [];
let identityReply = { status: 200, body: { decided: true } };
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  identityCalls.push({ url: String(url), init });
  if (String(url).endsWith("/protocol/openid-connect/token")) {
    const params = new URLSearchParams(String(init.body));
    if (params.get("client_secret") !== COMMAND_SECRET) {
      return new Response("{}", { status: 401 });
    }
    return new Response(JSON.stringify({ access_token: "synthetic-command-token" }), { status: 200 });
  }
  return new Response(JSON.stringify(identityReply.body), { status: identityReply.status });
};

async function seedIdentity() {
  const { Pool } = require("pg");
  const pool = new Pool({ connectionString: process.env.IDENTITY_DATABASE_URL });
  try {
    const dir = path.join(__dirname, "../../../services/identity-service/flyway/sql");
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      await pool.query(fs.readFileSync(path.join(dir, file), "utf8"));
    }
    for (const table of [
      "verification_decision_audit",
      "verification_check",
      "verification_case",
      "representative_authority",
      "organization_operator",
      "organization",
      "mobile_contact",
      "passport_document",
      "iranian_national_identity",
      "user_account",
    ]) {
      await pool.query(`DELETE FROM ${table}`);
    }
    const users = { ir: randomUUID(), ni: randomUUID() };
    for (const [key, category] of [["ir", "iranian_individual"], ["ni", "non_iranian_individual"]]) {
      await pool.query(
        `INSERT INTO user_account (user_account_id, account_category, email, first_name, last_name,
           registration_lifecycle, status, is_foreign, created_at, updated_at)
         VALUES ($1,$2,$3,'Synthetic','Applicant','active_restricted','active',$4,NOW(),NOW())`,
        [users[key], category, `${key}.applicant@example.test`, key === "ni"],
      );
    }
    const cases = { ir: randomUUID(), ni: randomUUID(), decided: randomUUID() };
    const insertCase = `INSERT INTO verification_case (verification_case_id, party_type, party_id, user_account_id,
        case_kind, status, created_at, updated_at) VALUES ($1,'natural_person',$2,$2,$3,$4,NOW(),NOW())`;
    await pool.query(insertCase, [cases.ir, users.ir, "iranian_individual_kyc", "under_review"]);
    await pool.query(insertCase, [cases.ni, users.ni, "non_iranian_identity", "under_review"]);
    await pool.query(insertCase, [cases.decided, users.ni, "iranian_individual_kyc", "approved"]);
    await pool.query(
      `INSERT INTO verification_check (verification_check_id, verification_case_id, check_purpose, provider_operation,
         result, provider_payload_ref, recorded_at)
       VALUES ($1,$2,'visual_kyc','compare_live_video_with_national_card','pending',$3,NOW())`,
      [randomUUID(), cases.ir, JSON.stringify({ trackId: "t-1", faceVerification: "0.91", liveness: "x<script>" })],
    );
    return { users, cases };
  } finally {
    await pool.end();
  }
}

async function adminAuditCount(action, status) {
  const { rows } = await query(
    `SELECT COUNT(*)::int AS c FROM admin_panel_audit WHERE action = $1 AND status = $2`,
    [action, status],
  );
  return rows[0].c;
}

async function run() {
  const { cases } = await seedIdentity();

  await ensureAdminSchema();
  for (const table of ["admin_panel_audit", "admin_permission_grant", "admin_auth_session", "admin_super_admin_singleton"]) {
    await query(`DELETE FROM ${table}`);
  }
  const saId = `sa-${randomUUID()}`;
  await query(
    `INSERT INTO admin_super_admin_singleton (singleton_key, keycloak_user_id, username, password_changed_at,
       totp_verified_at, created_at, updated_at) VALUES ('super_admin',$1,'sa_kyc',NOW(),NOW(),NOW(),NOW())`,
    [saId],
  );
  const saSession = randomUUID();
  await query(
    `INSERT INTO admin_auth_session (session_id, keycloak_user_id, state, created_at, last_activity_at,
       absolute_expires_at, revoked_at, username)
     VALUES ($1,$2,'active',NOW(),NOW(),NOW() + INTERVAL '12 hours',NULL,'sa_kyc')`,
    [saSession, saId],
  );

  // An operator holding kyc:decide (explicit row) but not the singleton.
  const opId = `op-${randomUUID()}`;
  const opSession = await mintOperatorSessionForTests({ query }, { keycloakUserId: opId, username: "op_kyc" });
  await query(
    `INSERT INTO admin_permission_grant (grant_id, grantee_keycloak_user_id, permission_key,
       granted_by_keycloak_user_id, granted_at) VALUES ($1,$2,'kyc:decide',$3,NOW())`,
    [randomUUID(), opId, saId],
  );

  // Unauthenticated and Main tokens are refused.
  {
    const res = mockRes();
    await queuesHandler(mockReq({}), res);
    assert.equal(res.statusCode, 401);
    const main = mockRes();
    await queuesHandler(
      mockReq({ headers: { authorization: `Bearer ${fakeJwt({ iss: "http://kc/realms/hamsu-main", azp: "hamsu-pwa" })}` } }),
      main,
    );
    assert.equal(main.statusCode, 403);
  }

  // kyc:decide does not imply queue access or preliminary review (D-144).
  {
    const res = mockRes();
    await queuesHandler(mockReq({ sessionId: opSession }), res);
    assert.equal(res.statusCode, 403);
    const view = mockRes();
    await caseHandler(mockReq({ sessionId: opSession, query: { caseId: cases.ir } }), view);
    assert.equal(view.statusCode, 403);
    const prelim = mockRes();
    await requestInfoHandler(mockReq({ sessionId: opSession, method: "POST", query: { caseId: cases.ir }, body: { reason: "x" } }), prelim);
    assert.equal(prelim.statusCode, 403);
    assert.ok((await adminAuditCount("admin.kyc.queue.list.denied", "denied")) >= 1);
  }

  // Super Admin queue: approved kinds only, pagination, validation, no sensitive search.
  {
    const res = mockRes();
    await queuesHandler(mockReq({ sessionId: saSession, query: { limit: "25", offset: "0" } }), res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(res.body.total, 1);
    assert.equal(res.body.items[0].verificationCaseId, cases.ir);
    assert.equal(res.body.items.some((i) => i.verificationCaseId === cases.ni), false, "non-Iranian review stays Proposed");
    assert.equal(res.body.items[0].emailMasked.includes("ir.applicant@"), false);
    assert.deepEqual(res.body.capabilities, { queueAccess: true, preliminaryReview: true, finalDecision: true });
    for (const bad of [{ limit: "7" }, { kind: "non_iranian_identity" }, { caseId: "nope" }, { nationalId: "0012345678" }, { status: "approved" }]) {
      const r = mockRes();
      await queuesHandler(mockReq({ sessionId: saSession, query: bad }), r);
      assert.equal(r.statusCode, 400, JSON.stringify(bad));
    }
    const byId = mockRes();
    await queuesHandler(mockReq({ sessionId: saSession, query: { caseId: cases.ir } }), byId);
    assert.equal(byId.body.total, 1);
  }

  // Case detail: evidence only for kyc:decide holders, sanitized; non-Iranian case is not exposed.
  {
    const res = mockRes();
    await caseHandler(mockReq({ sessionId: saSession, query: { caseId: cases.ir } }), res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const evidence = res.body.case.checks[0].evidence;
    assert.equal(evidence.faceVerification, "0.91");
    assert.equal(evidence.liveness, null, "non-decimal provider values are dropped");
    assert.equal(JSON.stringify(res.body).includes("<script>"), false);
    const ni = mockRes();
    await caseHandler(mockReq({ sessionId: saSession, query: { caseId: cases.ni } }), ni);
    assert.equal(ni.statusCode, 404);
  }

  // Preliminary review: same-origin required; forwards the operator token to identity support.
  {
    const cross = mockRes();
    await requestInfoHandler(
      mockReq({ sessionId: saSession, method: "POST", query: { caseId: cases.ir }, body: { reason: "x" }, origin: false }),
      cross,
    );
    assert.equal(cross.statusCode, 403);
    const empty = mockRes();
    await requestInfoHandler(mockReq({ sessionId: saSession, method: "POST", query: { caseId: cases.ir }, body: { reason: " " } }), empty);
    assert.equal(empty.statusCode, 400);
    const niRes = mockRes();
    await requestInfoHandler(mockReq({ sessionId: saSession, method: "POST", query: { caseId: cases.ni }, body: { reason: "x" } }), niRes);
    assert.equal(niRes.statusCode, 404);

    identityCalls.length = 0;
    identityReply = { status: 200, body: { status: "correction_required" } };
    const ok = mockRes();
    await requestInfoHandler(
      mockReq({ sessionId: saSession, method: "POST", query: { caseId: cases.ir }, body: { reason: "Video too dark" } }),
      ok,
    );
    // The fixture session holds no operator access token: nothing is forwarded without one.
    assert.equal(ok.statusCode, 401, JSON.stringify(ok.body));
    assert.equal(identityCalls.length, 0);
  }

  // Final decision: fails closed without the command secret file; nothing is sent to identity.
  {
    delete process.env.KYC_COMMAND_CLIENT_SECRET_FILE;
    identityCalls.length = 0;
    const res = mockRes();
    await decisionHandler(
      mockReq({ sessionId: saSession, method: "POST", query: { caseId: cases.ir }, body: { outcome: "approved", reason: "ok" } }),
      res,
    );
    assert.equal(res.statusCode, 503);
    assert.equal(identityCalls.length, 0);
  }

  // With the secret file: client-credentials token, then the internal command with session operator id.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hamsu-kyc-command-"));
  const secretFile = path.join(dir, "secret");
  fs.writeFileSync(secretFile, COMMAND_SECRET, { mode: 0o600 });
  process.env.KYC_COMMAND_CLIENT_SECRET_FILE = secretFile;
  {
    identityCalls.length = 0;
    identityReply = { status: 200, body: { decided: true, outcome: "approved" } };
    const res = mockRes();
    await decisionHandler(
      mockReq({
        sessionId: saSession,
        method: "POST",
        query: { caseId: cases.ir },
        body: { outcome: "approved", reason: "Evidence reviewed", operatorId: "forged", permissions: ["*"], verificationCaseId: cases.ni },
      }),
      res,
    );
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(identityCalls.length, 2);
    const tokenParams = new URLSearchParams(String(identityCalls[0].init.body));
    assert.equal(tokenParams.get("grant_type"), "client_credentials");
    assert.equal(tokenParams.get("client_id"), "hamsu-admin-kyc-command");
    assert.ok(identityCalls[1].url.endsWith("/internal/identity/kyc/final-decision"));
    assert.equal(identityCalls[1].init.headers.Authorization, "Bearer synthetic-command-token");
    const command = JSON.parse(identityCalls[1].init.body);
    assert.deepEqual(command, {
      verificationCaseId: cases.ir,
      outcome: "approved",
      reason: "Evidence reviewed",
      operatorId: saId,
    });
    assert.equal(await adminAuditCount("admin.kyc.case.final_decision", "success"), 1);
    const audit = await query(`SELECT detail::text AS d FROM admin_panel_audit WHERE action = 'admin.kyc.case.final_decision'`);
    assert.equal(audit.rows[0].d.includes(COMMAND_SECRET), false);
    assert.equal(audit.rows[0].d.includes("synthetic-command-token"), false);
  }

  // Identity conflict is passed through and audited as a failure.
  {
    const failuresBefore = await adminAuditCount("admin.kyc.case.final_decision", "failure");
    identityReply = { status: 409, body: { code: "CASE_ALREADY_DECIDED" } };
    const res = mockRes();
    await decisionHandler(
      mockReq({ sessionId: saSession, method: "POST", query: { caseId: cases.ir }, body: { outcome: "rejected", reason: "again" } }),
      res,
    );
    assert.equal(res.statusCode, 409);
    assert.equal(await adminAuditCount("admin.kyc.case.final_decision", "failure"), failuresBefore + 1);
  }

  // Revocation applies on the next request: losing the singleton removes queue access at once.
  {
    await query(`UPDATE admin_super_admin_singleton SET keycloak_user_id = $1 WHERE singleton_key = 'super_admin'`, [`other-${randomUUID()}`]);
    const res = mockRes();
    await queuesHandler(mockReq({ sessionId: saSession }), res);
    assert.ok([401, 403].includes(res.statusCode), String(res.statusCode));
    const decide = mockRes();
    identityCalls.length = 0;
    await decisionHandler(
      mockReq({ sessionId: saSession, method: "POST", query: { caseId: cases.ir }, body: { outcome: "approved", reason: "x" } }),
      decide,
    );
    assert.ok([401, 403].includes(decide.statusCode), String(decide.statusCode));
    assert.equal(identityCalls.length, 0);
  }

  // The generic support proxy no longer forwards KYC decisions.
  {
    const res = mockRes();
    await supportProxy(
      mockReq({
        sessionId: opSession,
        method: "POST",
        query: { path: ["verification", "non-iranian-identity", "decide"] },
        body: { outcome: "approved" },
      }),
      res,
    );
    assert.equal(res.statusCode, 404);
  }

  globalThis.fetch = realFetch;
  await getAdminPool().end();
  await closeIdentityReadPoolForTests();
  console.log("kyc-review.integration.test.cjs: ok");
}

run().catch(async (err) => {
  console.error(err);
  process.exit(1);
});
