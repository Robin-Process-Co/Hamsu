/**
 * D-142 parties directory authorization, privacy, and read-only proofs.
 * Requires disposable ADMIN_DB_URL, IDENTITY_DATABASE_URL, IDENTITY_DATABASE_READ_URL.
 */
const assert = require("assert");
const { randomUUID } = require("crypto");
const fs = require("fs");
const path = require("path");

if (
  !process.env.ADMIN_DB_URL ||
  !process.env.IDENTITY_DATABASE_URL ||
  !process.env.IDENTITY_DATABASE_READ_URL
) {
  console.error(
    "parties-directory.integration.test.cjs: ADMIN_DB_URL, IDENTITY_DATABASE_URL, IDENTITY_DATABASE_READ_URL required",
  );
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
const { sessionCookieName, loadSession } = require("./admin-auth-service.ts");
const { mintOperatorSessionForTests } = require("./test-fixtures/mint-operator-session.cjs");
const {
  grantPermission,
  revokePermission,
  IDENTITY_USERS_VIEW,
  IDENTITY_ORGANIZATIONS_VIEW,
} = require("./admin-rbac.ts");
const {
  inspectIdentityReadPrivileges,
  closeIdentityReadPoolForTests,
} = require("./identity-read-db.ts");

const usersHandler = require("../pages/api/identity/parties/users.ts").default;
const userDetailHandler = require("../pages/api/identity/parties/users/[userAccountId].ts").default;
const orgsHandler = require("../pages/api/identity/parties/organizations.ts").default;
const orgDetailHandler =
  require("../pages/api/identity/parties/organizations/[organizationId].ts").default;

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

function mockReq({ sessionId, method = "GET", query = {}, headers = {} } = {}) {
  const cookie = sessionId
    ? `${sessionCookieName()}=${encodeURIComponent(sessionId)}`
    : "";
  return {
    method,
    query,
    body: {},
    headers: { ...(cookie ? { cookie } : {}), ...headers },
    socket: { remoteAddress: "127.0.0.1" },
  };
}

function fakeJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.sig`;
}

async function identityOwner() {
  const { Pool } = require("pg");
  return new Pool({ connectionString: process.env.IDENTITY_DATABASE_URL });
}

/** Identity Flyway files in numeric version order (V10 after V9), as schema-bootstrap.ts applies them. */
function identityFlywayFiles(dir) {
  const version = (name) => Number(/^V(\d+)__/i.exec(name)?.[1] ?? Number.MAX_SAFE_INTEGER);
  return fs
    .readdirSync(dir)
    .filter((name) => /^V\d+__.*\.sql$/i.test(name))
    .sort((a, b) => version(a) - version(b) || (a < b ? -1 : a > b ? 1 : 0));
}

async function applyIdentitySchema(pool) {
  const dir = path.join(__dirname, "../../../services/identity-service/flyway/sql");
  const files = identityFlywayFiles(dir);
  for (const file of files) {
    await pool.query(fs.readFileSync(path.join(dir, file), "utf8"));
  }
}

async function seedIdentity(pool) {
  const now = "2026-01-02T00:00:00Z";
  const later = "2026-01-03T00:00:00Z";
  const iranianId = "aaaaaaaa-bbbb-4ccc-8ddd-000000000001";
  const foreignId = "aaaaaaaa-bbbb-4ccc-8ddd-000000000002";
  const operatorId = "aaaaaaaa-bbbb-4ccc-8ddd-000000000003";
  const rejectedId = "aaaaaaaa-bbbb-4ccc-8ddd-000000000004";
  const orgId = "bbbbbbbb-cccc-4ddd-8eee-000000000001";
  const caseRejected = randomUUID();
  const caseApproved = randomUUID();

  await pool.query(`DELETE FROM verification_check`);
  await pool.query(`DELETE FROM verification_case`);
  await pool.query(`DELETE FROM representative_authority`);
  await pool.query(`DELETE FROM organization_ceo_link`);
  await pool.query(`DELETE FROM organization_membership`);
  await pool.query(`DELETE FROM organization_operator`);
  await pool.query(`DELETE FROM organization`);
  await pool.query(`DELETE FROM terms_acceptance`);
  await pool.query(`DELETE FROM mobile_contact`);
  await pool.query(`DELETE FROM passport_document`);
  await pool.query(`DELETE FROM iranian_national_identity`);
  await pool.query(`DELETE FROM user_account`);

  const insertUser = `
    INSERT INTO user_account (
      user_account_id, keycloak_subject, account_category, email, email_verified_at,
      password_set_at, password_hash, first_name, last_name, nationality_country_code,
      registration_lifecycle, status, is_foreign, created_at, updated_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$14)
  `;
  await pool.query(insertUser, [
    iranianId,
    "kc-iranian",
    "iranian_individual",
    "iranian.user@example.test",
    now,
    now,
    "SHOULD_NOT_LEAK_HASH",
    "Sara",
    "Karimi",
    "IR",
    "active",
    "active",
    false,
    later,
  ]);
  await pool.query(insertUser, [
    foreignId,
    "kc-foreign",
    "non_iranian_individual",
    "foreign.user@example.test",
    null,
    null,
    null,
    null,
    null,
    "DE",
    "pending_email",
    "pending",
    true,
    now,
  ]);
  await pool.query(insertUser, [
    operatorId,
    "kc-operator",
    "legal_entity_operator",
    "operator.user@example.test",
    now,
    now,
    "SHOULD_NOT_LEAK_HASH",
    "Nima",
    "Operator",
    "IR",
    "active_restricted",
    "active",
    false,
    later,
  ]);
  await pool.query(insertUser, [
    rejectedId,
    "kc-rejected",
    "iranian_individual",
    "rejected.user@example.test",
    now,
    now,
    null,
    "Reza",
    "Rejected",
    "IR",
    "active",
    "active",
    false,
    now,
  ]);

  await pool.query(
    `INSERT INTO iranian_national_identity (user_account_id, national_id_number, created_at)
     VALUES ($1,'0012345678',$2), ($3,'12',$2)`,
    [iranianId, now, rejectedId],
  );
  await pool.query(
    `INSERT INTO passport_document (
       passport_document_id, user_account_id, country_of_issuance, passport_number,
       is_current, object_key, created_at, superseded_at
     ) VALUES ($1,$2,'DE','P99887766',TRUE,'secret-object-key',$3,NULL)`,
    [randomUUID(), foreignId, now],
  );
  await pool.query(
    `INSERT INTO mobile_contact (
       mobile_contact_id, user_account_id, e164_number, country_code, is_primary,
       recorded_at, ownership_match_status, access_verified_at, usable_for_recovery
     ) VALUES ($1,$2,'+989121234567','IR',TRUE,$3,'matched',$3,TRUE)`,
    [randomUUID(), iranianId, now],
  );
  await pool.query(
    `WITH text AS (
       INSERT INTO legal_text_version (kind, version_number, sections, valid_from, requires_acceptance, published_by, approval_reference)
       SELECT kind, number, '{"fa":[{"title":"x","paragraphs":["x"]}],"en":[{"title":"x","paragraphs":["x"]}]}', '2026-01-01', TRUE, 'synthetic', 'synthetic'
       FROM (VALUES ('terms', 1), ('terms', 2), ('privacy', 1)) v (kind, number) RETURNING legal_text_version_id)
     INSERT INTO legal_text_acceptance (user_account_id, legal_text_version_id, language, accepted_at) SELECT $1, legal_text_version_id, 'fa', $2 FROM text`,
    [iranianId, now],
  );
  await pool.query(
    `INSERT INTO organization (
       organization_id, legal_name, country_of_incorporation, company_registration_info,
       created_at, updated_at, status, is_foreign, kyb_status, registration_number
     ) VALUES ($1,'Acme Legal','IR','SENSITIVE_REG_PAYLOAD',$2,$2,'pending',FALSE,'not_started','REG-100')`,
    [orgId, later],
  );
  await pool.query(
    `INSERT INTO organization_operator (
       user_account_id, organization_id, ceo_full_name, ceo_identity_info, created_at
     ) VALUES ($1,$2,'Hidden CEO','RAW_CEO_IDENTITY',$3)`,
    [operatorId, orgId, later],
  );
  await pool.query(
    `INSERT INTO verification_case (
       verification_case_id, party_type, party_id, user_account_id, case_kind, status,
       created_at, updated_at
     ) VALUES ($1,'natural_person',$2,$2,'iranian_individual_kyc','rejected',$3,$3)`,
    [caseRejected, rejectedId, now],
  );
  await pool.query(
    `INSERT INTO verification_case (
       verification_case_id, party_type, party_id, user_account_id, case_kind, status,
       created_at, updated_at
     ) VALUES ($1,'natural_person',$2,$2,'iranian_individual_kyc','approved',$3,$3)`,
    [caseApproved, iranianId, later],
  );
  await pool.query(
    `INSERT INTO verification_check (
       verification_check_id, verification_case_id, check_purpose, result, recorded_at
     ) VALUES ($1,$2,'national_id_match','matched',$3)`,
    [randomUUID(), caseApproved, later],
  );

  return { iranianId, foreignId, operatorId, rejectedId, orgId };
}

async function resetAdmin() {
  await ensureAdminSchema();
  await ownerQuery(`DELETE FROM admin_panel_audit`);
  await ownerQuery(`DELETE FROM admin_permission_grant`);
  await ownerQuery(`DELETE FROM admin_auth_session`);
  await ownerQuery(`DELETE FROM admin_super_admin_singleton`);
}

async function seedSuperAdmin(state = "active") {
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
     ) VALUES ($1,$2,$3,NOW(),NOW(),NOW() + INTERVAL '12 hours',NULL,$4,'super_admin')`,
    [sessionId, keycloakUserId, state, username],
  );
  return { keycloakUserId, username, sessionId };
}

async function run() {
  const owner = await identityOwner();
  let ids;
  try {
    await applyIdentitySchema(owner);
    ids = await seedIdentity(owner);
  } finally {
    await owner.end();
  }

  await resetAdmin();
  const sa = await seedSuperAdmin("active");
  const loadedSa = await loadSession(sa.sessionId);
  assert.ok(loadedSa);

  const report = await inspectIdentityReadPrivileges();
  assert.equal(report.canMutate, false, JSON.stringify(report));

  {
    const res = mockRes();
    await usersHandler(mockReq({}), res);
    assert.equal(res.statusCode, 401);
  }

  {
    await query(
      `UPDATE admin_super_admin_singleton
       SET password_changed_at = NULL, totp_verified_at = NULL
       WHERE singleton_key = 'super_admin'`,
    );
    await query(`UPDATE admin_auth_session SET state = 'setup_password' WHERE session_id = $1`, [
      sa.sessionId,
    ]);
    const res = mockRes();
    await usersHandler(mockReq({ sessionId: sa.sessionId }), res);
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.code, "SETUP_INCOMPLETE");
    await query(
      `UPDATE admin_super_admin_singleton
       SET password_changed_at = NOW(), totp_verified_at = NOW()
       WHERE singleton_key = 'super_admin'`,
    );
    await query(`UPDATE admin_auth_session SET state = 'active' WHERE session_id = $1`, [
      sa.sessionId,
    ]);
  }

  {
    const res = mockRes();
    await usersHandler(
      mockReq({
        headers: {
          authorization: `Bearer ${fakeJwt({ iss: "http://idp/realms/hamsu-main", azp: "hamsu-pwa" })}`,
        },
      }),
      res,
    );
    assert.equal(res.statusCode, 403);
  }

  {
    const res = mockRes();
    await usersHandler(mockReq({ sessionId: sa.sessionId, method: "POST" }), res);
    assert.equal(res.statusCode, 405);
  }

  {
    const res = mockRes();
    await usersHandler(mockReq({ sessionId: sa.sessionId, query: { limit: "10" } }), res);
    assert.equal(res.statusCode, 400);
  }

  {
    const res = mockRes();
    await usersHandler(
      mockReq({ sessionId: sa.sessionId, query: { nationalId: "0012345678" } }),
      res,
    );
    assert.equal(res.statusCode, 400);
  }

  {
    const res = mockRes();
    await usersHandler(
      mockReq({
        sessionId: sa.sessionId,
        query: { q: "'; DROP TABLE user_account;--" },
      }),
      res,
    );
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const owner2 = await identityOwner();
    try {
      const still = await owner2.query(`SELECT COUNT(*)::int AS c FROM user_account`);
      assert.ok(still.rows[0].c >= 4);
    } finally {
      await owner2.end();
    }
  }

  let listBody;
  {
    const res = mockRes();
    await usersHandler(
      mockReq({ sessionId: sa.sessionId, query: { limit: "25", offset: "0" } }),
      res,
    );
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    listBody = res.body;
    assert.equal(listBody.limit, 25);
    assert.ok(listBody.total >= 4);
    const emails = listBody.items.map((row) => row.emailMasked);
    assert.equal(emails.some((value) => String(value).includes("iranian.user@")), false);
    assert.ok(emails.every((value) => String(value).includes("***@")));
    const operator = listBody.items.find((row) => row.userAccountId === ids.operatorId);
    assert.equal(operator.accountCategory, "legal_entity_operator");
    const foreign = listBody.items.find((row) => row.userAccountId === ids.foreignId);
    assert.equal(foreign.kycCaseStatus, "no_case");
    assert.equal(foreign.displayName, null);
    const rejected = listBody.items.find((row) => row.userAccountId === ids.rejectedId);
    assert.equal(rejected.kycCaseStatus, "rejected");
    const created = listBody.items.map((row) => `${row.createdAt}|${row.userAccountId}`);
    const sorted = [...created].sort().reverse();
    assert.deepEqual(created, sorted);
    const json = JSON.stringify(listBody);
    assert.equal(json.includes("SHOULD_NOT_LEAK_HASH"), false);
    assert.equal(json.includes("0012345678"), false);
  }

  {
    const res = mockRes();
    await userDetailHandler(
      mockReq({ sessionId: sa.sessionId, query: { userAccountId: ids.iranianId } }),
      res,
    );
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(res.body.email, "iranian.user@example.test");
    assert.equal(res.body.nationalIdMasked, "***5678");
    assert.equal(res.body.mobile.e164Masked, "+989***67");
    assert.deepEqual(res.body.termsAcceptance, { termsVersion: "2", privacyVersion: "1", acceptedAt: "2026-01-02T00:00:00.000Z" });
    assert.equal(res.body.participationEligibility.available, false);
    assert.equal(res.body.mainAccessPolicy.activated, false);
    assert.equal(res.body.verificationDecisionHistory.available, false);
    assert.equal(res.body.auditHistory.available, true);
    const json = JSON.stringify(res.body);
    assert.equal(json.includes("SHOULD_NOT_LEAK_HASH"), false);
    assert.equal(json.includes("kc-iranian"), false);
    assert.equal(json.includes("+989121234567"), false);
  }

  {
    const res = mockRes();
    await userDetailHandler(
      mockReq({ sessionId: sa.sessionId, query: { userAccountId: ids.rejectedId } }),
      res,
    );
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.nationalIdMasked, "***");
    assert.equal(res.body.verificationCases[0].status, "rejected");
  }

  {
    const res = mockRes();
    await userDetailHandler(
      mockReq({ sessionId: sa.sessionId, query: { userAccountId: ids.foreignId } }),
      res,
    );
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.verificationCases.length, 0);
    assert.equal(res.body.passport.passportNumberMasked, "***7766");
    assert.equal(JSON.stringify(res.body).includes("secret-object-key"), false);
    assert.equal(JSON.stringify(res.body).includes("P99887766"), false);
  }

  {
    const res = mockRes();
    await orgsHandler(mockReq({ sessionId: sa.sessionId }), res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const org = res.body.items.find((row) => row.organizationId === ids.orgId);
    assert.ok(org);
    assert.equal(org.kybStatus, "not_started");
    assert.equal(org.registeringOperatorId, ids.operatorId);
    assert.equal(org.registeringOperatorEmailMasked, "o***@example.test");
    assert.equal(JSON.stringify(res.body).includes("SENSITIVE_REG_PAYLOAD"), false);
  }

  {
    const res = mockRes();
    await orgDetailHandler(
      mockReq({ sessionId: sa.sessionId, query: { organizationId: ids.orgId } }),
      res,
    );
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(res.body.kybStatus, "not_started");
    assert.equal(res.body.boardMembers.available, false);
    assert.equal(res.body.authorizedSignatories.available, false);
    const json = JSON.stringify(res.body);
    assert.equal(json.includes("RAW_CEO_IDENTITY"), false);
    assert.equal(json.includes("Hidden CEO"), false);
    assert.equal(json.includes("SENSITIVE_REG_PAYLOAD"), false);
  }

  const usersOnlyId = `users-${randomUUID()}`;
  const usersOnlySession = await mintOperatorSessionForTests(
    { query },
    { keycloakUserId: usersOnlyId, username: `users_${randomUUID().slice(0, 8)}` },
  );
  await grantPermission({
    actor: loadedSa,
    granteeKeycloakUserId: usersOnlyId,
    permissionKey: IDENTITY_USERS_VIEW,
    ipAddress: "127.0.0.1",
  });
  {
    const usersRes = mockRes();
    await usersHandler(mockReq({ sessionId: usersOnlySession }), usersRes);
    assert.equal(usersRes.statusCode, 200);
    const orgsRes = mockRes();
    await orgsHandler(mockReq({ sessionId: usersOnlySession }), orgsRes);
    assert.equal(orgsRes.statusCode, 403);
    const orgDetail = mockRes();
    await orgDetailHandler(
      mockReq({ sessionId: usersOnlySession, query: { organizationId: ids.orgId } }),
      orgDetail,
    );
    assert.equal(orgDetail.statusCode, 403);
    const userDetail = mockRes();
    await userDetailHandler(
      mockReq({ sessionId: usersOnlySession, query: { userAccountId: ids.iranianId } }),
      userDetail,
    );
    assert.equal(userDetail.statusCode, 200);
    assert.equal(userDetail.body.auditHistory.available, false);
  }

  const orgsOnlyId = `orgs-${randomUUID()}`;
  const orgsOnlySession = await mintOperatorSessionForTests(
    { query },
    { keycloakUserId: orgsOnlyId, username: `orgs_${randomUUID().slice(0, 8)}` },
  );
  await grantPermission({
    actor: loadedSa,
    granteeKeycloakUserId: orgsOnlyId,
    permissionKey: IDENTITY_ORGANIZATIONS_VIEW,
    ipAddress: "127.0.0.1",
  });
  {
    const orgsRes = mockRes();
    await orgsHandler(mockReq({ sessionId: orgsOnlySession }), orgsRes);
    assert.equal(orgsRes.statusCode, 200);
    const usersRes = mockRes();
    await usersHandler(mockReq({ sessionId: orgsOnlySession }), usersRes);
    assert.equal(usersRes.statusCode, 403);
    const userDetail = mockRes();
    await userDetailHandler(
      mockReq({ sessionId: orgsOnlySession, query: { userAccountId: ids.operatorId } }),
      userDetail,
    );
    assert.equal(userDetail.statusCode, 403);
    const orgDetail = mockRes();
    await orgDetailHandler(
      mockReq({ sessionId: orgsOnlySession, query: { organizationId: ids.orgId } }),
      orgDetail,
    );
    assert.equal(orgDetail.statusCode, 200);
    assert.equal(orgDetail.body.registeringOperator.accountCategory, undefined);
    assert.equal(orgDetail.body.registeringOperator.emailMasked, "o***@example.test");
  }

  {
    const { rows } = await query(
      `SELECT grant_id FROM admin_permission_grant
       WHERE grantee_keycloak_user_id = $1 AND permission_key = $2 AND revoked_at IS NULL`,
      [usersOnlyId, IDENTITY_USERS_VIEW],
    );
    await revokePermission({
      actor: loadedSa,
      grantId: rows[0].grant_id,
      ipAddress: "127.0.0.1",
    });
    const res = mockRes();
    await usersHandler(mockReq({ sessionId: usersOnlySession }), res);
    assert.equal(res.statusCode, 403);
  }

  {
    await ownerQuery(`ALTER TABLE admin_permission_grant RENAME TO admin_permission_grant_away`);
    const res = mockRes();
    await usersHandler(mockReq({ sessionId: sa.sessionId }), res);
    assert.equal(res.statusCode, 503);
    assert.equal(res.body.code, "PERMISSION_LOOKUP_FAILED");
    await ownerQuery(`ALTER TABLE admin_permission_grant_away RENAME TO admin_permission_grant`);
  }

  {
    const saved = process.env.IDENTITY_DATABASE_READ_URL;
    await closeIdentityReadPoolForTests();
    process.env.IDENTITY_DATABASE_READ_URL = process.env.IDENTITY_DATABASE_URL;
    const res = mockRes();
    await usersHandler(mockReq({ sessionId: sa.sessionId }), res);
    assert.equal(res.statusCode, 503);
    assert.equal(res.body.code, "IDENTITY_DATABASE_READ_ROLE_NOT_READONLY");
    await closeIdentityReadPoolForTests();
    process.env.IDENTITY_DATABASE_READ_URL = saved;
  }

  {
    const { rows } = await query(
      `SELECT action, detail FROM admin_panel_audit
       WHERE action LIKE 'admin.parties.%'
       ORDER BY timestamp DESC`,
    );
    assert.ok(rows.length > 0);
    const blob = JSON.stringify(rows);
    assert.equal(blob.includes("0012345678"), false);
    assert.equal(blob.includes("iranian.user@example.test"), false);
    assert.equal(blob.includes("+989121234567"), false);
    assert.equal(blob.includes("P99887766"), false);
    assert.ok(rows.some((row) => row.action === "admin.parties.users.list"));
    assert.ok(rows.some((row) => String(row.action).endsWith(".denied")));
  }

  await getAdminPool().end();
  await closeIdentityReadPoolForTests();
  console.log("parties-directory.integration.test.cjs: ok");
}

run().catch(async (err) => {
  console.error(err);
  try {
    await getAdminPool().end();
  } catch {
    /* ignore */
  }
  try {
    await closeIdentityReadPoolForTests();
  } catch {
    /* ignore */
  }
  process.exit(1);
});
