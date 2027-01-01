/**
 * D-141 / D-144 Admin KYC queue, case workspace, preliminary review and final decision.
 * Three independent keys: kyc:queue:view, kyc:preliminary:review, kyc:decide (D-144 amendment);
 * the singleton Super Admin holds all three as explicit day-one defaults.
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
process.env.KYC_COMMAND_AUDIENCE = "hamsu-identity-kyc-command";

const { register } = require("ts-node");
register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});

const { query, ensureAdminSchema, getAdminPool } = require("./admin-db.ts");
const { ownerQuery } = require("./test-fixtures/admin-owner-db.cjs");
const { sessionCookieName } = require("./admin-auth-service.ts");
const { mintOperatorSessionForTests } = require("./test-fixtures/mint-operator-session.cjs");
const { seal } = require("./crypto-box.ts");
const { closeIdentityReadPoolForTests } = require("./identity-read-db.ts");
const { withFinnotechReadiness } = require("./finnotech-readiness.ts");
const { FINNOTECH_SERVICE_KEYS } = require("./finnotech-settings.ts");

const queuesHandler = require("../pages/api/identity/kyc/queues.ts").default;
const caseHandler = require("../pages/api/identity/kyc/cases/[caseId].ts").default;
const decisionHandler = require("../pages/api/identity/kyc/cases/[caseId]/decision.ts").default;
const prelimHandler = require("../pages/api/identity/kyc/cases/[caseId]/request-missing-information.ts").default;
const supportProxy = require("../pages/api/support/[...path].ts").default;
const scannerHandler = require("../pages/api/system/malware-scanner.ts").default;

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

/** The operator's server-side session token, as stored after sign-in. */
const sessionToken = (sub) => seal(fakeJwt({ sub, exp: Math.floor(Date.now() / 1000) + 3600 }));
let exchanges = 0;
let exchangeRefused = false;
const identityCalls = [];
let identityReply = { status: 200, body: { decided: true } };
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  identityCalls.push({ url: String(url), init });
  if (String(url).endsWith("/protocol/openid-connect/token")) {
    const params = new URLSearchParams(String(init.body));
    if (params.get("grant_type") === "urn:ietf:params:oauth:grant-type:token-exchange") {
      if (exchangeRefused) return new Response(JSON.stringify({ error: "invalid_token" }), { status: 400 });
      exchanges += 1;
      return new Response(JSON.stringify({ access_token: `synthetic-operator-token-${exchanges}` }), { status: 200 });
    }
    if (params.get("client_secret") !== COMMAND_SECRET) {
      return new Response("{}", { status: 401 });
    }
    return new Response(JSON.stringify({ access_token: "synthetic-command-token" }), { status: 200 });
  }
  return new Response(JSON.stringify(identityReply.body), { status: identityReply.status });
};

/** Identity Flyway files in numeric version order (V10 after V9), as schema-bootstrap.ts applies them. */
function identityFlywayFiles(dir) {
  const version = (name) => Number(/^V(\d+)__/i.exec(name)?.[1] ?? Number.MAX_SAFE_INTEGER);
  return fs
    .readdirSync(dir)
    .filter((name) => /^V\d+__.*\.sql$/i.test(name))
    .sort((a, b) => version(a) - version(b) || (a < b ? -1 : a > b ? 1 : 0));
}

async function seedIdentity() {
  const { Pool } = require("pg");
  const pool = new Pool({ connectionString: process.env.IDENTITY_DATABASE_URL });
  try {
    const dir = path.join(__dirname, "../../../services/identity-service/flyway/sql");
    for (const file of identityFlywayFiles(dir)) {
      await pool.query(fs.readFileSync(path.join(dir, file), "utf8"));
    }
    for (const table of [
      "verification_decision_audit",
      "visual_kyc_result",
      "kyb_check_result",
      "identity_inquiry_result",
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
    const cases = { ir: randomUUID(), ni: randomUUID(), decided: randomUUID(), kyb: randomUUID(), authority: randomUUID() };
    const insertCase = `INSERT INTO verification_case (verification_case_id, party_type, party_id, user_account_id,
        case_kind, status, created_at, updated_at) VALUES ($1,'natural_person',$2,$2,$3,$4,NOW(),NOW())`;
    await pool.query(insertCase, [cases.ir, users.ir, "iranian_individual_kyc", "under_review"]);
    await pool.query(insertCase, [cases.ni, users.ni, "non_iranian_identity", "under_review"]);
    await pool.query(insertCase, [cases.decided, users.ni, "iranian_individual_kyc", "approved"]);
    await pool.query(insertCase, [cases.kyb, users.ir, "company_kyb", "under_review"]);
    const visualCheck = randomUUID();
    await pool.query(
      `INSERT INTO verification_check (verification_check_id, verification_case_id, check_purpose, provider_operation,
         result, provider_payload_ref, recorded_at)
       VALUES ($1,$2,'visual_kyc','compare_live_video_with_national_card','pending',$3,NOW())`,
      [visualCheck, cases.ir, randomUUID()],
    );
    await pool.query(
      `INSERT INTO visual_kyc_result (verification_check_id, face_verification, liveness, speech_similarity,
         print_liveness, replay_liveness, registry_tracking_code, recorded_at)
       VALUES ($1, 0.91, 0.88, NULL, '<script>x</script>', NULL, 'TRK', NOW())`,
      [visualCheck],
    );
    const inquiryCheck = randomUUID();
    await pool.query(
      `INSERT INTO verification_check (verification_check_id, verification_case_id, check_purpose, provider_operation,
         result, provider_payload_ref, recorded_at)
       VALUES ($1,$2,'national_identity','identification_inquiry','matched',$3,NOW() + INTERVAL '1 second')`,
      [inquiryCheck, cases.ir, randomUUID()],
    );
    await pool.query(
      `INSERT INTO identity_inquiry_result (verification_check_id, national_code, birth_date, registry_first_name, registry_last_name, life_status)
       VALUES ($1,'0011111111','1371/06/18','Registry','Name','alive')`,
      [inquiryCheck],
    );
    const kybCheck = randomUUID();
    await pool.query(
      `INSERT INTO verification_check (verification_check_id, verification_case_id, check_purpose, provider_operation,
         result, provider_payload_ref, recorded_at)
       VALUES ($1,$2,'company_registration','kyb_company_info','passed',$3,NOW())`,
      [kybCheck, cases.kyb, randomUUID()],
    );
    await pool.query(
      `INSERT INTO kyb_check_result (verification_check_id, operation, company_title, registration_no,
         registration_status, recorded_at)
       VALUES ($1,'company_info','Synthetic Oil Co','555','active',NOW())`,
      [kybCheck],
    );
    const [organizationId, authorityId] = [randomUUID(), randomUUID()];
    await pool.query(
      `INSERT INTO organization (organization_id, legal_name, country_of_incorporation, company_registration_info, created_at, updated_at)
       VALUES ($1,'Synthetic Oil Co','IR','synthetic',NOW(),NOW())`, [organizationId]);
    await pool.query(
      `INSERT INTO organization_operator (user_account_id, organization_id, ceo_full_name, ceo_identity_info, ceo_identity_evidence_at, created_at)
       VALUES ($1,$2,'Synthetic CEO','synthetic','2026-01-02T00:00:00Z',NOW())`, [users.ir, organizationId]);
    await pool.query(
      `INSERT INTO representative_authority (representative_authority_id, organization_id, user_account_id, status, signing_authority_status, created_at, updated_at)
       VALUES ($1,$2,$3,'pending','established',NOW(),NOW())`, [authorityId, organizationId, users.ir]);
    await pool.query(
      `INSERT INTO verification_case (verification_case_id, party_type, party_id, user_account_id, case_kind, status, created_at, updated_at)
       VALUES ($1,'legal_entity',$2,$3,'authority','approved',NOW(),NOW())`, [cases.authority, authorityId, users.ir]);
    await pool.query(
      `INSERT INTO verification_check (verification_check_id, verification_case_id, check_purpose, provider_operation, result, recorded_at)
       SELECT gen_random_uuid(), $1, 'authorized_signatory_listing', 'kyb_authorized_signatories', 'matched',
              '2026-01-01T00:00:00Z'::timestamptz + n * interval '1 minute' FROM generate_series(0, 209) n`, [cases.authority]);
    return { users, cases };
  } finally {
    await pool.end();
  }
}

/** The review reads identity with a login that cannot write, so a changed case needs the owner's. */
async function setCaseStatus(caseId, status, changed = false) {
  const { Pool } = require("pg");
  const pool = new Pool({ connectionString: process.env.IDENTITY_DATABASE_URL });
  try {
    await pool.query("UPDATE verification_case SET status = $2, updated_at = CASE WHEN $3 THEN NOW() ELSE updated_at END WHERE verification_case_id = $1", [caseId, status, changed]);
  } finally {
    await pool.end();
  }
}

async function setCaseKind(caseId, kind) {
  const { Pool } = require("pg");
  const pool = new Pool({ connectionString: process.env.IDENTITY_DATABASE_URL });
  try {
    await pool.query("UPDATE verification_case SET case_kind = $2 WHERE verification_case_id = $1", [caseId, kind]);
  } finally {
    await pool.end();
  }
}

async function recordApprovalMode(approvers) {
  const { Pool } = require("pg");
  const pool = new Pool({ connectionString: process.env.IDENTITY_DATABASE_URL });
  try {
    await pool.query("INSERT INTO approval_mode_change (process, approvers, reason, changed_by) VALUES ('company_approval',$1,'Synthetic','sa')", [approvers]);
  } finally {
    await pool.end();
  }
}

async function addFirstApproval(caseId, actorId) {
  const { Pool } = require("pg");
  const pool = new Pool({ connectionString: process.env.IDENTITY_DATABASE_URL });
  try {
    await pool.query(
      `INSERT INTO verification_decision_audit (verification_decision_audit_id, verification_case_id, action, outcome, reason,
         decided_by_actor_id, permission_key_used, case_kind, previous_status, new_status, decided_at)
       VALUES ($1,$2,'approve','first_approval','Synthetic reason',$3,'kyc:decide','company_kyb','under_review','under_review',NOW())`,
      [randomUUID(), caseId, actorId]);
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

async function readinessOfInquiry() {
  const status = { contractConfirmed: true, contracted: true, configured: "yes", credentialCheck: "unknown", contractEntitlement: "unknown", serviceEnabled: true, operationalVerification: "unknown", state: "enabled" };
  const keys = FINNOTECH_SERVICE_KEYS;
  const view = await withFinnotechReadiness({
    configured: true, environment: "production", credentialVersion: 1,
    services: Object.fromEntries(keys.map((key) => [key, true])),
    serviceStatus: Object.fromEntries(keys.map((key) => [key, { ...status }])),
  });
  assert.equal(view.serviceStatus.deathStatusInquiry.state, "enabled");
  assert.ok(view.readiness.identificationInquiry.operationalAt);
  return view.serviceStatus.identificationInquiry.state;
}

async function run() {
  const { cases } = await seedIdentity();

  await ensureAdminSchema();
  for (const table of ["admin_panel_audit", "admin_permission_grant", "admin_auth_session", "admin_super_admin_singleton"]) {
    await ownerQuery(`DELETE FROM ${table}`);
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
       absolute_expires_at, revoked_at, username, access_token_ciphertext, principal_kind)
     VALUES ($1,$2,'active',NOW(),NOW(),NOW() + INTERVAL '12 hours',NULL,'sa_kyc',$3,'super_admin')`,
    [saSession, saId, sessionToken(saId)],
  );

  // An operator holding kyc:decide (explicit row) but not the singleton.
  const opId = `op-${randomUUID()}`;
  const opSession = await mintOperatorSessionForTests({ query }, { keycloakUserId: opId, username: "op_kyc", accessTokenCiphertext: sessionToken(opId) });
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

  // A third operator with no KYC grant at all; a queue-only and a preliminary-only operator.
  const plainId = `plain-${randomUUID()}`;
  const plainSession = await mintOperatorSessionForTests({ query }, { keycloakUserId: plainId, username: "op_plain" });
  const queueId = `queue-${randomUUID()}`;
  const queueSession = await mintOperatorSessionForTests({ query }, { keycloakUserId: queueId, username: "op_queue" });
  const prelimId = `prelim-${randomUUID()}`;
  const prelimSession = await mintOperatorSessionForTests({ query }, { keycloakUserId: prelimId, username: "op_prelim", accessTokenCiphertext: sessionToken(prelimId) });
  for (const [grantee, key] of [[queueId, "kyc:queue:view"], [prelimId, "kyc:preliminary:review"]]) {
    await query(
      `INSERT INTO admin_permission_grant (grant_id, grantee_keycloak_user_id, permission_key,
         granted_by_keycloak_user_id, granted_at) VALUES ($1,$2,$3,$4,NOW())`,
      [randomUUID(), grantee, key, saId],
    );
  }

  // Queue: explicit kyc:queue:view only; kyc:decide and preliminary review do not imply it.
  for (const sid of [opSession, plainSession, prelimSession]) {
    const res = mockRes();
    await queuesHandler(mockReq({ sessionId: sid }), res);
    assert.equal(res.statusCode, 403, "queue access needs kyc:queue:view");
  }
  assert.ok((await adminAuditCount("admin.kyc.queue.list.denied", "denied")) >= 3);
  for (const sid of [saSession, queueSession]) {
    const res = mockRes();
    await queuesHandler(mockReq({ sessionId: sid }), res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const ids = res.body.items.map((item) => item.verificationCaseId);
    assert.ok(ids.includes(cases.ir));
    assert.ok(ids.includes(cases.kyb), "corporate cases are queued");
    assert.equal(ids.includes(cases.ni), false, "non-Iranian review stays Proposed");
    assert.equal(ids.includes(cases.decided), false);
    assert.equal(res.body.counts.company_kyb, 1);
  }

  // Case detail: any of the three capabilities opens it; typed provider evidence is returned
  // as stored decimals; text is returned as data (React escapes it).
  {
    const denied = mockRes();
    await caseHandler(mockReq({ sessionId: plainSession, query: { caseId: cases.ir } }), denied);
    assert.equal(denied.statusCode, 403);
    const res = mockRes();
    await caseHandler(mockReq({ sessionId: opSession, query: { caseId: cases.ir } }), res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.capabilities, { queueAccess: false, preliminaryReview: false, finalDecision: true });
    assert.equal(res.body.case.checks.length, 2);
    const accountName = res.body.case.applicant.name;
    assert.ok(accountName);
    assert.deepEqual([res.body.case.checks[0].inquiry, res.body.case.checks[1].inquiry], [null, { registryName: "Registry Name", recordedName: accountName, lifeStatus: "alive" }]);
    // A recorded inquiry is what makes that service "operational"; a service without a journey stays "authenticated" at most.
    assert.equal(await readinessOfInquiry(), "operational");
    // The same evidence on a CEO case is about the CEO, not about the holder of the account.
    await setCaseKind(cases.ir, "ceo_kyc");
    const ceo = mockRes();
    await caseHandler(mockReq({ sessionId: opSession, query: { caseId: cases.ir } }), ceo);
    await setCaseKind(cases.ir, "iranian_individual_kyc");
    assert.equal(ceo.body.case.checks[1].inquiry.recordedName, "Synthetic CEO");
    assert.equal(JSON.stringify(res.body).includes("0011111111") || JSON.stringify(res.body).includes("1371/06/18"), false, "what was asked is not shown");
    assert.equal(res.body.case.checks[0].visual.faceVerification, "0.91");
    assert.equal(res.body.case.checks[0].visual.liveness, "0.88");
    assert.equal(res.body.case.checks[0].visual.speechSimilarity, null);
    assert.equal(res.body.case.checks[0].kyb, null);
    const prelimView = mockRes();
    await caseHandler(mockReq({ sessionId: prelimSession, query: { caseId: cases.kyb } }), prelimView);
    assert.equal(prelimView.statusCode, 200);
    assert.deepEqual(prelimView.body.capabilities, { queueAccess: false, preliminaryReview: true, finalDecision: false });
    assert.equal(prelimView.body.case.checks[0].kyb.companyTitle, "Synthetic Oil Co");
    assert.equal(prelimView.body.case.checks[0].visual, null);
    const sa = mockRes();
    await caseHandler(mockReq({ sessionId: saSession, query: { caseId: cases.ir } }), sa);
    assert.equal(sa.statusCode, 200);
    assert.deepEqual(sa.body.capabilities, { queueAccess: true, preliminaryReview: true, finalDecision: true });
    // Non-Iranian review stays Proposed.
    const r = mockRes();
    await caseHandler(mockReq({ sessionId: opSession, query: { caseId: cases.ni } }), r);
    assert.equal(r.statusCode, 404);
    const d = mockRes();
    await decisionHandler(
      mockReq({ sessionId: opSession, method: "POST", query: { caseId: cases.ni }, body: { outcome: "approved", reason: "x" } }),
      d,
    );
    assert.ok([404, 503].includes(d.statusCode), String(d.statusCode));
  }

  // Preliminary review: kyc:preliminary:review only; kyc:decide does not imply it.
  {
    identityCalls.length = 0;
    const noKey = mockRes();
    await prelimHandler(
      mockReq({ sessionId: opSession, method: "POST", query: { caseId: cases.ir }, body: { reason: "Too dark" } }),
      noKey,
    );
    assert.equal(noKey.statusCode, 403);
    const crossOrigin = mockRes();
    await prelimHandler(
      mockReq({ sessionId: prelimSession, method: "POST", origin: false, query: { caseId: cases.ir }, body: { reason: "Too dark" } }),
      crossOrigin,
    );
    assert.equal(crossOrigin.statusCode, 403);
    const empty = mockRes();
    await prelimHandler(mockReq({ sessionId: prelimSession, method: "POST", query: { caseId: cases.ir }, body: { reason: " " } }), empty);
    assert.equal(empty.statusCode, 400);
    delete process.env.KYC_COMMAND_CLIENT_SECRET_FILE;
    const closed = mockRes();
    await prelimHandler(mockReq({ sessionId: prelimSession, method: "POST", query: { caseId: cases.ir }, body: { reason: "Too dark" } }), closed);
    assert.equal(closed.statusCode, 503);
    assert.equal(identityCalls.length, 0, "nothing reaches identity without a check or credential");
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

  // With the secret file: client-credentials token, an operator token exchanged from the
  // session, then the internal command. No operator id is stated.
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
    assert.equal(identityCalls.length, 3);
    const tokenParams = new URLSearchParams(String(identityCalls[0].init.body));
    assert.equal(tokenParams.get("grant_type"), "client_credentials");
    assert.equal(tokenParams.get("client_id"), "hamsu-admin-kyc-command");
    const exchangeParams = new URLSearchParams(String(identityCalls[1].init.body));
    assert.equal(exchangeParams.get("audience"), "hamsu-identity-kyc-command");
    assert.equal(exchangeParams.get("scope"), "hamsu-identity-kyc-command-aud");
    assert.ok(identityCalls[2].url.endsWith("/internal/identity/kyc/final-decision"));
    const sent = identityCalls[2].init.headers;
    assert.equal(sent.Authorization, "Bearer synthetic-command-token");
    assert.equal(sent["x-admin-operator-token"], "synthetic-operator-token-1");
    assert.equal(sent["x-admin-permission"], "kyc:decide");
    assert.equal(sent["x-admin-super-admin"], "true");
    assert.equal("x-admin-operator-id" in sent, false);
    const command = JSON.parse(identityCalls[2].init.body);
    assert.deepEqual(command, {
      verificationCaseId: cases.ir,
      outcome: "approved",
      reason: "Evidence reviewed",
    });
    assert.equal(await adminAuditCount("admin.kyc.case.final_decision", "success"), 1);
    const audit = await query(`SELECT detail::text AS d FROM admin_panel_audit WHERE action = 'admin.kyc.case.final_decision'`);
    assert.equal(audit.rows[0].d.includes(COMMAND_SECRET), false);
    assert.equal(/synthetic-(command|operator)-token/.test(audit.rows[0].d), false);
  }

  // Preliminary review command: same client credential, own internal path, a new operator token.
  {
    identityCalls.length = 0;
    identityReply = { status: 200, body: { status: "correction_required" } };
    const res = mockRes();
    await prelimHandler(
      mockReq({
        sessionId: prelimSession,
        method: "POST",
        query: { caseId: cases.kyb },
        body: { reason: "Registry status unclear", operatorId: "forged", authorizationBasis: "kyc:decide" },
      }),
      res,
    );
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.ok(identityCalls[2].url.endsWith("/internal/identity/kyc/request-missing-information"));
    assert.equal(identityCalls[2].init.headers["x-admin-operator-token"], "synthetic-operator-token-2");
    assert.equal(identityCalls[2].init.headers["x-admin-permission"], "kyc:preliminary:review");
    assert.equal("x-admin-super-admin" in identityCalls[2].init.headers, false, "only the recorded Super Admin is stated as such");
    assert.deepEqual(JSON.parse(identityCalls[2].init.body), {
      verificationCaseId: cases.kyb,
      reason: "Registry status unclear",
    });
    assert.equal(await adminAuditCount("admin.kyc.case.request_missing_information", "success"), 1);
  }

  // One or two people for an approval: the Super Admin only, and only the known fields.
  {
    const modeHandler = require("../pages/api/identity/kyc/approval-mode").default;
    const send = async (sessionId, method, rest = {}) => {
      identityCalls.length = 0;
      const res = mockRes();
      await modeHandler(mockReq({ sessionId, method, ...rest }), res);
      return res;
    };
    const change = { process: "company_approval", approvers: 2, reason: "Synthetic" };
    assert.deepEqual([(await send(undefined, "GET")).statusCode, (await send(opSession, "GET")).statusCode], [401, 403]);
    const refused = await send(opSession, "POST", { body: change });
    assert.deepEqual([refused.statusCode, refused.body.code, identityCalls.length], [403, "SUPER_ADMIN_ONLY", 0]);
    assert.equal((await send(saSession, "POST", { body: change, origin: false })).statusCode, 403);
    assert.equal(await adminAuditCount("admin.kyc.approval_mode.change.denied", "denied"), 2);
    identityReply = { status: 200, body: { process: "company_approval", approvers: 2 } };
    assert.equal((await send(saSession, "POST", { body: { ...change, operatorId: "forged" } })).statusCode, 200);
    const sent = identityCalls[identityCalls.length - 1];
    assert.ok(sent.url.endsWith("/internal/identity/approval-modes"));
    assert.deepEqual(JSON.parse(sent.init.body), change);
    assert.equal(await adminAuditCount("admin.kyc.approval_mode.change", "success"), 1);
    assert.equal((await send(saSession, "GET")).statusCode, 200);
  }

  // Test accounts: the Super Admin only, only the known steps and fields, and the reason stays out of the audit record.
  {
    const handler = require("../pages/api/identity/test-accounts/[[...path]]").default;
    const send = async (sessionId, method, path = [], body = undefined, origin = undefined) => {
      identityCalls.length = 0;
      const res = mockRes();
      await handler(mockReq({ sessionId, method, query: { path }, body, ...(origin === false ? { origin } : {}) }), res);
      return res;
    };
    const entry = "5f0c1f4e-6a4b-4a51-9a63-0a4b5a1f7c11";
    const added = { userAccountId: entry, days: 5, reason: "Synthetic words" };
    assert.deepEqual([(await send(undefined, "GET")).statusCode, (await send(opSession, "GET")).body.code], [401, "SUPER_ADMIN_ONLY"]);
    assert.deepEqual([(await send(opSession, "POST", [], added)).statusCode, (await send(saSession, "POST", [], added, false)).statusCode, identityCalls.length], [403, 403, 0]);
    assert.deepEqual([(await send(saSession, "POST", [entry, "approve"], added)).statusCode, (await send(saSession, "POST", ["x", "end"], added)).statusCode,
      (await send(saSession, "GET", [entry, "end"])).statusCode, (await send(saSession, "DELETE")).statusCode, identityCalls.length], [404, 404, 405, 405, 0]);
    identityReply = { status: 200, body: { id: entry } };
    for (const [path, body, url, code] of [
      [[], added, "/internal/identity/test-accounts", "admin.kyc.test_account.add"],
      [[entry, "verify"], { reason: "Synthetic words" }, `/internal/identity/test-accounts/${entry}/verify`, "admin.kyc.test_account.verify"],
      [[entry, "end"], { reason: "Synthetic words" }, `/internal/identity/test-accounts/${entry}/end`, "admin.kyc.test_account.end"],
    ]) {
      assert.equal((await send(saSession, "POST", path, { ...body, operatorId: "forged" })).statusCode, 200, url);
      const sent = identityCalls[identityCalls.length - 1];
      assert.ok(sent.url.endsWith(url), sent.url);
      assert.deepEqual(JSON.parse(sent.init.body), body);
      assert.equal(await adminAuditCount(code, "success"), 1, code);
    }
    assert.equal((await send(saSession, "GET")).statusCode, 200);
  }

  // The window of an identity check: the same rule, and only its own steps and fields.
  {
    const handler = require("../pages/api/identity/identity-tests/[[...path]]").default;
    const send = async (sessionId, method, path = [], body = undefined, origin = undefined) => {
      identityCalls.length = 0;
      const res = mockRes();
      await handler(mockReq({ sessionId, method, query: { path }, body, ...(origin === false ? { origin } : {}) }), res);
      return res;
    };
    const entry = "5f0c1f4e-6a4b-4a51-9a63-0a4b5a1f7c12";
    const opened = { userAccountId: entry, hours: 2, costApproval: "Synthetic approval", reason: "Synthetic words" };
    assert.deepEqual([(await send(undefined, "GET")).statusCode, (await send(opSession, "GET")).body.code], [401, "SUPER_ADMIN_ONLY"]);
    assert.deepEqual([(await send(opSession, "POST", [], opened)).statusCode, (await send(saSession, "POST", [], opened, false)).statusCode, identityCalls.length], [403, 403, 0]);
    assert.deepEqual([(await send(saSession, "POST", [entry, "verify"], opened)).statusCode, (await send(saSession, "POST", ["x", "end"], opened)).statusCode,
      (await send(saSession, "GET", [entry, "end"])).statusCode, (await send(saSession, "DELETE")).statusCode, identityCalls.length], [404, 404, 405, 405, 0]);
    identityReply = { status: 200, body: { id: entry } };
    for (const [path, body, url, code] of [
      [[], opened, "/internal/identity/identity-tests", "admin.kyc.identity_test.open"],
      [[entry, "end"], { reason: "Synthetic words" }, `/internal/identity/identity-tests/${entry}/end`, "admin.kyc.identity_test.end"],
    ]) {
      assert.equal((await send(saSession, "POST", path, { ...body, operatorId: "forged" })).statusCode, 200, url);
      const sent = identityCalls[identityCalls.length - 1];
      assert.ok(sent.url.endsWith(url), sent.url);
      assert.deepEqual(JSON.parse(sent.init.body), body);
      assert.equal(await adminAuditCount(code, "success"), 1, code);
    }
    assert.equal((await send(saSession, "GET")).statusCode, 200);
  }

  // Privacy requests: the Super Admin only, only the known steps and fields, and nothing written goes into the audit record.
  {
    const privacyHandler = require("../pages/api/privacy-requests/[[...path]]").default;
    const send = async (sessionId, method, path, { query = {}, ...rest } = {}) => {
      identityCalls.length = 0;
      const res = mockRes();
      await privacyHandler(mockReq({ sessionId, method, query: { ...query, path }, ...rest }), res);
      return res;
    };
    const id = cases.kyb;
    identityReply = { status: 200, body: { total: 0, requests: [] } };
    assert.deepEqual([(await send(undefined, "GET")).statusCode, (await send(opSession, "GET")).statusCode, identityCalls.length], [401, 403, 0]);
    assert.equal((await send(opSession, "POST", [id, "answer"], { body: {} })).body.code, "SUPER_ADMIN_ONLY");
    assert.equal((await send(saSession, "POST", [id, "take"], { origin: false })).statusCode, 403);
    for (const [method, path] of [["POST", undefined], ["POST", [id]], ["GET", [id, "take"]], ["GET", ["x"]], ["POST", [id, "constructor"]], ["POST", [id, "take", "x"]], ["DELETE", [id]]]) {
      assert.equal((await send(saSession, method, path)).statusCode, 404, `${method} ${path}`);
    }
    assert.equal(identityCalls.length, 0);
    assert.equal((await send(saSession, "GET", undefined, { query: { state: "closed" } })).statusCode, 200);
    assert.ok(identityCalls.at(-1).url.endsWith("/internal/identity/privacy-requests?state=closed"));
    await send(saSession, "GET", [id]);
    assert.ok(identityCalls.at(-1).url.endsWith(`/privacy-requests/${id}`));
    const words = { answer: "Private answer", authorityCheck: "Private check" };
    assert.equal((await send(saSession, "POST", [id, "answer"], { body: { ...words, operatorId: "forged" } })).statusCode, 200);
    assert.ok(identityCalls.at(-1).url.endsWith(`/privacy-requests/${id}/answer`));
    assert.deepEqual(JSON.parse(identityCalls.at(-1).init.body), words);
    assert.equal(await adminAuditCount("admin.privacy.answer", "success"), 1);
    assert.equal(await adminAuditCount("admin.privacy.answer.denied", "denied"), 1);

    // The corrections of a category follow the same rules, with their own steps.
    const categoryHandler = require("../pages/api/category-corrections/[[...path]]").default;
    const correct = async (sessionId, method, path, body) => {
      identityCalls.length = 0;
      const res = mockRes();
      await categoryHandler(mockReq({ sessionId, method, query: { path }, body }), res);
      return res;
    };
    const decision = { answer: "Private answer", evidenceCheck: "Private check" };
    assert.deepEqual([(await correct(undefined, "GET")).statusCode, (await correct(opSession, "POST", [id, "approve"], decision)).body.code, identityCalls.length],
      [401, "SUPER_ADMIN_ONLY", 0]);
    assert.equal((await correct(saSession, "POST", [id, "answer"], decision)).statusCode, 404, "a step of the other requests");
    assert.equal((await correct(saSession, "POST", [id, "approve"], { ...decision, operatorId: "forged" })).statusCode, 200);
    assert.ok(identityCalls.at(-1).url.endsWith(`/internal/identity/category-corrections/${id}/approve`));
    assert.deepEqual(JSON.parse(identityCalls.at(-1).init.body), decision);
    assert.equal(await adminAuditCount("admin.category.approve", "success"), 1);
  }

  // Legal documents: one permission for each operation, only the known fields, and the list says what the operator may do.
  {
    const legalHandler = require("../pages/api/legal-documents/[[...path]]").default;
    const send = async (sessionId, method, path, { query = {}, ...rest } = {}) => {
      identityCalls.length = 0;
      const res = mockRes();
      await legalHandler(mockReq({ sessionId, method, query: { ...query, path }, ...rest }), res);
      return res;
    };
    identityReply = { status: 200, body: { documents: [] } };
    assert.equal((await send(prelimSession, "GET", undefined)).statusCode, 403);
    assert.equal((await send(prelimSession, "POST", ["publish"], { body: {} })).statusCode, 403);
    assert.equal(identityCalls.length, 0);
    assert.equal(await adminAuditCount("admin.legal.publish.denied", "denied"), 1);
    for (const [method, path] of [["GET", ["save"]], ["POST", ["drafts", cases.kyb]], ["GET", ["drafts"]], ["GET", ["drafts", "x"]], ["DELETE", undefined], ["GET", ["constructor"]]]) {
      assert.equal((await send(saSession, method, path)).statusCode, 404, `${method} ${path}`);
    }
    assert.deepEqual((await send(saSession, "GET", undefined)).body, { documents: [], mayWrite: true, mayPublish: true, approvesAlone: true });
    assert.ok(identityCalls[identityCalls.length - 1].url.endsWith("/internal/identity/legal-documents"));
    await send(saSession, "GET", ["text"], { query: { kind: "terms", version: "1", other: "x" } });
    assert.ok(identityCalls[identityCalls.length - 1].url.endsWith("/legal-documents/text?kind=terms&version=1"));
    assert.equal(identityCalls[identityCalls.length - 1].init.headers["x-admin-permission"], "legal_text:view");
    identityReply = { status: 409, body: { code: "SECOND_PERSON_REQUIRED" } };
    const own = await send(saSession, "POST", ["publish"], { body: { draftId: cases.kyb, revision: 2, approvalReference: "a", legalReviewReference: "b", operatorId: "forged" } });
    assert.deepEqual([own.statusCode, own.body.code], [409, "SECOND_PERSON_REQUIRED"]);
    const sent = identityCalls[identityCalls.length - 1];
    assert.equal(sent.init.headers["x-admin-permission"], "legal_text:publish");
    assert.deepEqual(JSON.parse(sent.init.body), { draftId: cases.kyb, revision: 2, approvalReference: "a", legalReviewReference: "b" });
    assert.equal(await adminAuditCount("admin.legal.publish", "failure"), 1);
    assert.equal((await send(prelimSession, "POST", ["end-test-texts"], { body: { reason: "x" } })).statusCode, 403);
    identityReply = { status: 200, body: { endedAt: "2027-01-01T00:00:00.000Z" } };
    assert.equal((await send(saSession, "POST", ["end-test-texts"], { body: { reason: "Synthetic", operatorId: "forged" } })).statusCode, 200);
    assert.deepEqual(JSON.parse(identityCalls.at(-1).init.body), { reason: "Synthetic" });
    assert.equal(identityCalls.at(-1).init.headers["x-admin-permission"], "legal_text:publish");
    assert.equal(await adminAuditCount("admin.legal.end_test_texts", "success"), 1);
  }

  // Evidence policy for foreign parties: two keys, each command has its own, either one may read, and only known fields pass.
  {
    const policyHandler = require("../pages/api/identity/evidence-policies/[[...path]]").default;
    const send = async (sessionId, method, path, body) => {
      identityCalls.length = 0;
      const res = mockRes();
      await policyHandler(mockReq({ sessionId, method, query: { path }, body }), res);
      return res;
    };
    identityReply = { status: 200, body: { newest: 0, inForce: null, versions: [] } };
    assert.deepEqual([(await send(undefined, "GET")).statusCode, (await send(prelimSession, "GET")).statusCode, (await send(prelimSession, "POST", ["prepare"], {})).statusCode], [401, 403, 403]);
    for (const [method, path] of [["GET", ["prepare"]], ["GET", ["0"]], ["GET", ["1", "x"]], ["POST", ["1"]], ["POST", undefined], ["POST", ["constructor"]]]) {
      assert.equal((await send(saSession, method, path, {})).statusCode, 404, `${method} ${path}`);
    }
    assert.equal(identityCalls.length, 0);
    assert.deepEqual((await send(saSession, "GET")).body, { newest: 0, inForce: null, versions: [], mayPrepare: true, mayApprove: true, approvesAlone: true });
    assert.equal(identityCalls.at(-1).init.headers["x-admin-permission"], "kyc:evidence_policy:prepare");
    await send(saSession, "GET", ["3"]);
    assert.ok(identityCalls.at(-1).url.endsWith("/internal/identity/evidence-policies/3"));
    identityReply = { status: 409, body: { code: "SECOND_PERSON_REQUIRED" } };
    const own = await send(saSession, "POST", ["approve"], { version: 3, approvalReference: "a", operatorId: "forged" });
    assert.deepEqual([own.statusCode, own.body], [409, { code: "SECOND_PERSON_REQUIRED" }]);
    assert.equal(identityCalls.at(-1).init.headers["x-admin-permission"], "kyc:evidence_policy:approve");
    assert.deepEqual(JSON.parse(identityCalls.at(-1).init.body), { version: 3, approvalReference: "a" });
    assert.equal(await adminAuditCount("admin.evidence_policy.approve", "failure"), 1);
  }

  // Checking an approved representative again: kyc:decide only, own internal path.
  {
    const activateHandler = require("../pages/api/identity/kyc/cases/[caseId]/activate-representative").default;
    const send = async (sessionId, body) => {
      identityCalls.length = 0;
      const res = mockRes();
      await activateHandler(mockReq({ sessionId, method: "POST", query: { caseId: cases.kyb }, body }), res);
      return res;
    };
    const identityEvidenceAt = "2026-01-02T00:00:00.000Z";
    assert.equal((await send(prelimSession, { reason: "x", identityEvidenceAt })).statusCode, 403);
    assert.equal(identityCalls.length, 0);
    assert.equal((await send(saSession, { reason: " ", identityEvidenceAt })).statusCode, 400);
    assert.equal((await send(saSession, { reason: "x" })).statusCode, 400, "the reviewed evidence is named");
    assert.equal(identityCalls.length, 0);
    identityReply = { status: 200, body: { activated: true } };
    assert.equal((await send(saSession, { reason: "Evidence is there now", identityEvidenceAt, operatorId: "forged" })).statusCode, 200);
    const sent = identityCalls.at(-1);
    assert.ok(sent.url.endsWith("/internal/identity/kyc/activate-representative"));
    assert.equal(sent.init.headers["x-admin-permission"], "kyc:decide");
    assert.deepEqual(JSON.parse(sent.init.body), { verificationCaseId: cases.kyb, reason: "Evidence is there now", identityEvidenceAt });
    assert.equal(await adminAuditCount("admin.kyc.case.activate_representative", "success"), 1);
  }

  // The other commands of this kind: same permission, each with its own path and audit action.
  for (const name of ["deactivate-representative", "request-new-video", "repeat-identity-inquiry"]) {
    const handler = require(`../pages/api/identity/kyc/cases/[caseId]/${name}.ts`).default;
    const send = async (sessionId, method = "POST", origin = undefined) => {
      identityCalls.length = 0;
      const res = mockRes();
      await handler(mockReq({ sessionId, method, origin, query: { caseId: cases.kyb }, body: { reason: "Left the company" } }), res);
      return res.statusCode;
    };
    identityReply = { status: 200, body: {} };
    assert.deepEqual([await send(prelimSession), await send(queueSession), await send(saSession, "GET"), await send(saSession, "POST", false)], [403, 403, 405, 403]);
    assert.equal(identityCalls.length, 0);
    assert.equal(await send(saSession), 200);
    const sent = identityCalls.at(-1);
    assert.ok(sent.url.endsWith(`/internal/identity/kyc/${name}`));
    assert.equal(sent.init.headers["x-admin-permission"], "kyc:decide");
    assert.deepEqual(JSON.parse(sent.init.body), { verificationCaseId: cases.kyb, reason: "Left the company" });
    assert.equal(await adminAuditCount(`admin.kyc.case.${name.replace(/-/g, "_")}`, "success"), 1);
  }

  // An approved authority case is found by its status only, and names where the representative stands.
  // More than 200 checks: the newest are read, still in the order of time.
  {
    const list = async (q) => {
      const res = mockRes();
      await queuesHandler(mockReq({ sessionId: queueSession, query: q }), res);
      assert.equal(res.statusCode, 200, JSON.stringify(res.body));
      return res.body.items.map((i) => i.verificationCaseId);
    };
    assert.deepEqual(await list({ status: "approved", kind: "authority" }), [cases.authority]);
    assert.equal((await list({})).includes(cases.authority), false);
    const res = mockRes();
    await caseHandler(mockReq({ sessionId: opSession, query: { caseId: cases.authority } }), res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.case.representative.authority, "pending");
    assert.match(res.body.case.representative.identityEvidenceAt, /^2026-01-02T/);
    assert.equal(res.body.case.representative.companyRejected, false);
    // A rejected case of the company closes the way to another video.
    await setCaseStatus(cases.kyb, "rejected");
    const closed = mockRes();
    await caseHandler(mockReq({ sessionId: opSession, query: { caseId: cases.authority } }), closed);
    assert.equal(closed.body.case.representative.companyRejected, true);
    await setCaseStatus(cases.kyb, "under_review");
    const times = res.body.case.checks.map((k) => k.recordedAt);
    assert.equal(times.length, 200);
    assert.deepEqual(times, [...times].sort());
    assert.equal(times.at(-1), "2026-01-01T03:29:00.000Z", "the newest of 210 is there");
    const plain = mockRes();
    await caseHandler(mockReq({ sessionId: opSession, query: { caseId: cases.kyb } }), plain);
    assert.equal(plain.body.case.representative, null);
    assert.equal(plain.body.case.firstApproval, null);
    // A first approval waits for another operator until the case changes.
    const awaiting = async () => {
      const res = mockRes();
      await queuesHandler(mockReq({ sessionId: queueSession }), res);
      return res.body.items.filter((i) => i.awaitingSecondApproval).map((i) => i.verificationCaseId);
    };
    assert.deepEqual(await awaiting(), []);
    await addFirstApproval(cases.kyb, opId);
    assert.deepEqual(await awaiting(), [cases.kyb]);
    const firstApproval = async (sessionId) => {
      const res = mockRes();
      await caseHandler(mockReq({ sessionId, query: { caseId: cases.kyb } }), res);
      return res.body.case.firstApproval;
    };
    assert.deepEqual([(await firstApproval(opSession)).byViewer, (await firstApproval(saSession)).byViewer, (await firstApproval(saSession)).actorId], [true, false, opId]);
    // One person is enough for the Super Admin only, until the setting says two.
    const alone = async (sessionId) => {
      const res = mockRes();
      await caseHandler(mockReq({ sessionId, query: { caseId: cases.kyb } }), res);
      return res.body.case.approvesAlone;
    };
    assert.deepEqual([await alone(opSession), await alone(saSession)], [false, true]);
    await recordApprovalMode(2);
    assert.equal(await alone(saSession), false);
    await recordApprovalMode(1);
    assert.equal(await alone(saSession), true);
    await setCaseStatus(cases.kyb, "under_review", true);
    assert.equal(await firstApproval(saSession), null);
    assert.deepEqual(await awaiting(), []);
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

  // What identity-service did decides the answer: a lost audit write, a server error without a
  // code and a timeout never read as "nothing was changed", and nothing is sent a second time.
  {
    const decide = async () => {
      identityCalls.length = 0;
      const res = mockRes();
      await decisionHandler(
        mockReq({ sessionId: saSession, method: "POST", query: { caseId: cases.ir }, body: { outcome: "approved", reason: "outcome" } }),
        res,
      );
      assert.equal(identityCalls.filter((c) => c.url.includes("/internal/")).length, 1, "sent once");
      assert.equal(identityCalls.at(-1).init.redirect, "manual");
      return [res.statusCode, res.body.code];
    };
    identityReply = { status: 200, body: { decided: true } };
    await ownerQuery(`ALTER TABLE admin_panel_audit ADD CONSTRAINT refuse_success CHECK (status <> 'success') NOT VALID`);
    try {
      assert.deepEqual(await decide(), [200, undefined], "the decision was made, although its audit row was lost");
    } finally {
      await ownerQuery(`ALTER TABLE admin_panel_audit DROP CONSTRAINT refuse_success`);
    }
    identityReply = { status: 500, body: { statusCode: 500, message: "Internal server error" } };
    assert.deepEqual(await decide(), [504, "COMMAND_OUTCOME_UNKNOWN"]);
    identityReply = { status: 503, body: { code: "SIGNING_KEYS_STALE" } };
    assert.deepEqual(await decide(), [503, "SIGNING_KEYS_STALE"]);
    const mocked = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      const answer = await mocked(url, init);
      if (String(url).includes("/internal/")) throw new DOMException("timed out", "TimeoutError");
      return answer;
    };
    try {
      assert.deepEqual(await decide(), [504, "COMMAND_OUTCOME_UNKNOWN"]);
    } finally {
      globalThis.fetch = mocked;
    }
    assert.equal(await adminAuditCount("admin.kyc.case.final_decision", "incomplete"), 2);
  }

  // Support: Super Admin only, on the internal route, with the exchanged operator token.
  {
    identityCalls.length = 0;
    identityReply = { status: 200, body: { tickets: [] } };
    const denied = mockRes();
    await supportProxy(mockReq({ sessionId: opSession, query: { path: ["tickets"] } }), denied);
    assert.equal(denied.statusCode, 403);
    assert.equal(identityCalls.length, 0);
    const listed = mockRes();
    await supportProxy(mockReq({ sessionId: saSession, query: { path: ["tickets"] }, headers: { authorization: "Bearer pasted-synthetic-token" } }), listed);
    assert.equal(listed.statusCode, 200, JSON.stringify(listed.body));
    const last = identityCalls.at(-1);
    assert.ok(last.url.endsWith("/internal/identity/support/tickets"));
    assert.equal(last.init.headers.Authorization, "Bearer synthetic-command-token");
    assert.match(last.init.headers["x-admin-operator-token"], /^synthetic-operator-token-/);
  }

  // The identity provider refuses the exchange: 401, nothing is sent, the Admin session ends.
  {
    exchangeRefused = true;
    identityCalls.length = 0;
    const refusedSession = await mintOperatorSessionForTests({ query }, { keycloakUserId: opId, username: "op_kyc", accessTokenCiphertext: sessionToken(opId) });
    const res = mockRes();
    await decisionHandler(
      mockReq({ sessionId: refusedSession, method: "POST", query: { caseId: cases.ir }, body: { outcome: "approved", reason: "ok then" } }),
      res,
    );
    assert.deepEqual([res.statusCode, res.body.code], [401, "OPERATOR_TOKEN_INVALID"]);
    assert.equal(identityCalls.some((c) => c.url.includes("/internal/")), false);
    const { rows } = await query(`SELECT revoked_at FROM admin_auth_session WHERE session_id = $1`, [refusedSession]);
    assert.ok(rows[0].revoked_at, "the Admin session is over");
    exchangeRefused = false;
  }

  // Revocation applies on the next request: a revoked grant and a changed singleton both
  // remove kyc:decide at once, and nothing is sent to identity.
  {
    await query(`UPDATE admin_permission_grant SET revoked_at = NOW() WHERE grantee_keycloak_user_id = $1`, [opId]);
    await query(`UPDATE admin_super_admin_singleton SET keycloak_user_id = $1 WHERE singleton_key = 'super_admin'`, [`other-${randomUUID()}`]);
    for (const sid of [opSession, saSession]) {
      const decide = mockRes();
      identityCalls.length = 0;
      await decisionHandler(
        mockReq({ sessionId: sid, method: "POST", query: { caseId: cases.ir }, body: { outcome: "approved", reason: "x" } }),
        decide,
      );
      assert.ok([401, 403].includes(decide.statusCode), String(decide.statusCode));
      assert.equal(identityCalls.length, 0);
      const view = mockRes();
      await caseHandler(mockReq({ sessionId: sid, query: { caseId: cases.ir } }), view);
      assert.ok([401, 403].includes(view.statusCode), String(view.statusCode));
    }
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

  // The support queue uses only the session's own token; a pasted bearer is ignored (TASK 13B).
  {
    const before = identityCalls.length;
    const res = mockRes();
    await supportProxy(
      mockReq({
        sessionId: opSession,
        method: "GET",
        query: { path: ["tickets"] },
        headers: { authorization: "Bearer pasted-synthetic-token" },
      }),
      res,
    );
    const forwarded = identityCalls.slice(before).map((c) => c.init?.headers?.Authorization);
    assert.ok(!forwarded.includes("Bearer pasted-synthetic-token"), "a pasted bearer must never be forwarded");
  }

  // A failed call shows, and an earlier answer that is used again does not hide it.
  {
    const { Pool } = require("pg");
    const pool = new Pool({ connectionString: process.env.IDENTITY_DATABASE_URL });
    const record = (result, reference, seconds) => pool.query(
      `INSERT INTO verification_check (verification_check_id, verification_case_id, check_purpose, provider_operation, result, provider_payload_ref, recorded_at)
       VALUES ($1,$2,'national_identity','identification_inquiry',$3,$4,NOW() + make_interval(secs => $5))`,
      [randomUUID(), cases.kyb, result, reference, seconds]);
    const answered = randomUUID();
    await record("matched", answered, 10);
    await record("technical_failure", randomUUID(), 20);
    assert.equal(await readinessOfInquiry(), "unavailable");
    await record("matched", answered, 30);
    assert.equal(await readinessOfInquiry(), "unavailable");
    await record("matched", randomUUID(), 40);
    assert.equal(await readinessOfInquiry(), "operational");
    await pool.end();
  }

  // D-206: the scan status needs its own key, is asked with the operator's token, and an answer that is none shows nothing.
  {
    const watcher = `op-${randomUUID()}`;
    const watcherSession = await mintOperatorSessionForTests({ query }, { keycloakUserId: watcher, username: "op_watch", accessTokenCiphertext: sessionToken(watcher) });
    const ask = async (sessionId) => { const res = mockRes(); await scannerHandler(mockReq({ sessionId }), res); return res; };
    identityCalls.length = 0;
    assert.equal((await ask(undefined)).statusCode, 401);
    assert.equal((await ask(watcherSession)).statusCode, 403);
    assert.equal(identityCalls.length, 0, "nothing is asked without the key");
    assert.equal(await adminAuditCount("admin.malware_scanner.view", "denied"), 1);
    await ownerQuery(
      `INSERT INTO admin_permission_grant (grant_id, grantee_keycloak_user_id, permission_key, granted_by_keycloak_user_id, granted_at)
       VALUES ($1,$2,'system_monitoring:view',$3,NOW())`,
      [randomUUID(), watcher, saId]);
    const status = {
      checkedAt: "2026-12-30T12:00:00.000Z", accepting: false, oldestWaitingAt: null,
      scanner: { condition: "not_configured", engine: null, signatureVersion: null, signaturesAt: null, maxSignatureAgeHours: null },
      files: { pending: 0, failed: 0, clean: 0, infected: 0 },
    };
    identityReply = { status: 200, body: { ...status, unexpected: "x" } };
    const seen = await ask(watcherSession);
    assert.deepEqual([seen.statusCode, seen.body], [200, status]);
    const call = identityCalls.at(-1);
    assert.ok(call.url.endsWith("/internal/identity/document-scan/status"));
    assert.equal(call.init.method, "GET");
    assert.equal(call.init.headers["x-admin-permission"], "system_monitoring:view");
    assert.match(call.init.headers["x-admin-operator-token"], /^synthetic-operator-token-/);
    for (const reply of [{ status: 200, body: {} }, { status: 500, body: status }]) {
      identityReply = reply;
      assert.deepEqual([(await ask(watcherSession)).statusCode], [503]);
    }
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
