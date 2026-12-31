/**
 * Audit search with a real Admin database: who may read, stable pages, filters, and nothing shown
 * when the read cannot be recorded (D-071, D-117). Requires a disposable ADMIN_DB_URL.
 */
const assert = require("assert");
const { randomUUID } = require("crypto");
const path = require("path");

if (!process.env.ADMIN_DB_URL) {
  console.error("audit-search.integration.test.cjs: ADMIN_DB_URL required");
  process.exit(1);
}
process.env.HAMSU_ADMIN_SESSION_TEST_FIXTURE = "1";
process.env.ADMIN_SESSION_SECRET = process.env.ADMIN_SESSION_SECRET || "d133-integration-test-session-secret-32b";
const ORIGIN = "https://admin.example.test";
process.env.ADMIN_PANEL_ORIGIN = ORIGIN;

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
const { default: handler, config } = require("../pages/api/audit/search.ts");

async function ask(sessionId, search = {}, extra = {}) {
  const res = {
    statusCode: 200, body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    setHeader() {}, getHeader() { return undefined; },
  };
  const cookie = sessionId ? { cookie: `${sessionCookieName()}=${encodeURIComponent(sessionId)}` } : {};
  await handler({ method: extra.method || "POST", query: {}, body: search, headers: { origin: ORIGIN, ...cookie, ...extra.headers }, socket: { remoteAddress: "127.0.0.1" } }, res);
  return res;
}

const HOUR = 3_600_000;
const START = Date.now();
async function write(actor, action, status, target, hoursAgo) {
  const id = randomUUID();
  await query(
    `INSERT INTO admin_panel_audit (panel_audit_id, timestamp, admin_actor_id, action, target_resource_id, ip_address, status, detail)
     VALUES ($1, $2, $3, $4, $5, '192.0.2.10', $6, '{"note":"not shown"}')`,
    [id, new Date(START - hoursAgo * HOUR), actor, action, target, status],
  );
  return id;
}
const reads = async (status) => (await query("SELECT detail FROM admin_panel_audit WHERE action LIKE 'admin.audit.search%' AND status = $1", [status])).rows;

async function run() {
  await ensureAdminSchema();
  for (const table of ["admin_panel_audit", "admin_permission_grant", "admin_auth_session", "admin_super_admin_singleton"]) await ownerQuery(`DELETE FROM ${table}`);
  const root = `sa-${randomUUID()}`;
  await query(
    `INSERT INTO admin_super_admin_singleton (singleton_key, keycloak_user_id, username, password_changed_at, totp_verified_at, created_at, updated_at)
     VALUES ('super_admin',$1,'sa_audit',NOW(),NOW(),NOW(),NOW())`, [root]);
  const rootSession = randomUUID();
  await query(
    `INSERT INTO admin_auth_session (session_id, keycloak_user_id, state, created_at, last_activity_at, absolute_expires_at, revoked_at, username, principal_kind)
     VALUES ($1,$2,'active',NOW(),NOW(),NOW() + INTERVAL '12 hours',NULL,'sa_audit','super_admin')`, [rootSession, root]);
  const plain = `op-${randomUUID()}`;
  const plainSession = await mintOperatorSessionForTests({ query }, { keycloakUserId: plain, username: "op_audit" });

  // Without the key, without a session, with a Main token or another method: no record leaves, and the refusal is recorded.
  assert.equal((await ask(plainSession)).statusCode, 403);
  assert.equal((await ask(null)).statusCode, 401);
  const token = ["{}", JSON.stringify({ iss: "http://kc/realms/hamsu-main", azp: "hamsu-pwa" })].map((p) => Buffer.from(p).toString("base64url")).join(".");
  assert.equal((await ask(rootSession, {}, { headers: { authorization: `Bearer ${token}.x` } })).statusCode, 403);
  assert.equal((await ask(rootSession, {}, { method: "GET" })).statusCode, 405);
  assert.equal((await reads("denied")).length, 3);
  // The session cookie alone is not enough: the request has to come from the panel itself.
  for (const headers of [{ origin: undefined }, { origin: "https://other.example.test" }, { "sec-fetch-site": "cross-site" }]) {
    const refused = await ask(rootSession, {}, { headers });
    assert.equal(refused.statusCode, 403, JSON.stringify(headers));
    assert.equal(refused.body.items, undefined);
  }
  assert.equal((await reads("denied")).filter((r) => r.detail.reason === "origin_rejected").length, 3);
  assert.equal((await reads("success")).length, 0);
  assert.equal(config.api.bodyParser.sizeLimit, "4kb");

  await ownerQuery("DELETE FROM admin_panel_audit");
  // Five records of the same moment: only the id keeps their order, and no page may skip or repeat one.
  const caseId = randomUUID();
  const same = [];
  for (let i = 0; i < 5; i += 1) same.push(await write(plain, "admin.kyc.case.view", "success", caseId, 1));
  const older = await write(root, "admin.config.publish", "failure", null, 240);
  const oldest = await write("unauthenticated", "admin.smtp.denied", "denied", "smtp:default", 2160);

  const seen = [];
  let cursor;
  for (let page = 0; page < 3; page += 1) {
    const res = await ask(rootSession, { range: "7", section: "identity", limit: "2", ...(cursor ? { cursor } : {}) });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    seen.push(...res.body.items.map((item) => item.id));
    cursor = res.body.nextCursor;
  }
  assert.equal(cursor, null, "the last page has no next one");
  assert.deepEqual(seen, [...same].sort().reverse());

  const ids = async (search) => {
    const res = await ask(rootSession, { range: "all", ...search });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    return res.body.items.filter((item) => item.action !== "admin.audit.search").map((item) => item.id);
  };
  assert.equal((await ids({})).length, 7);
  assert.equal((await ids({ range: "30" })).includes(oldest), false);
  assert.deepEqual(await ids({ section: "config" }), [older]);
  assert.deepEqual(await ids({ status: "denied" }), [oldest]);
  assert.deepEqual(await ids({ q: "smtp:default" }), [oldest]);
  assert.equal((await ids({ q: caseId })).length, 5);
  assert.equal((await ids({ q: "op_audit" })).length, 5, "an operator by user name");
  assert.equal((await ids({ q: "OP_Audit" })).length, 5, "in any case");
  assert.equal((await ids({ q: plain })).length, 5, "and by id");
  assert.deepEqual(await ids({ q: "smtp:%" }), [], "the text is not a pattern");

  // A composite record is found by each of its whole parts, not by a piece of one.
  const granted = await write(root, "admin.permission.grant", "success", `audit:view:${plain}`, 2);
  assert.deepEqual(await ids({ q: plain, section: "permissions" }), [granted]);
  assert.deepEqual(await ids({ q: "audit:view" }), [granted]);
  assert.deepEqual(await ids({ q: "audit:vie" }), []);
  // A sign-in is shown under an account or as unknown.
  const typed = await write("Synthetic Text 7", "admin.login", "failure", null, 2);
  const named = await write("op_audit", "admin.login", "failure", null, 2);
  assert.deepEqual(await ids({ q: "Synthetic Text 7" }), []);
  const signIns = await ask(rootSession, { range: "7", status: "failure" });
  assert.deepEqual(Object.fromEntries(signIns.body.items.map((item) => [item.id, item.actorId])), { [typed]: "unknown", [named]: "op_audit" });
  assert.deepEqual(await ids({ q: "unknown" }), [typed]);

  // What is shown: names of operators, and neither the detail nor the network address.
  const shown = await ask(rootSession, { range: "7", section: "identity" });
  assert.equal(shown.body.actors[plain], "op_audit");
  assert.deepEqual(Object.keys(shown.body.items[0]).sort(), ["action", "actorId", "at", "id", "status", "target"]);
  assert.doesNotMatch(JSON.stringify(shown.body), /not shown|192\.0\.2\.10/);

  // Each read is recorded with the names of its filters, not with the text searched for.
  const recorded = await reads("success");
  assert.ok(recorded.length > 10);
  assert.ok(recorded.some((r) => r.detail.filterNames.includes("text")));
  assert.equal(JSON.stringify(recorded).includes(caseId), false);
  assert.equal((await ask(rootSession, { status: "nonsense" })).statusCode, 400);
  assert.equal((await ask(rootSession, "q=x")).statusCode, 400);

  // A read that cannot be recorded shows nothing.
  await ownerQuery("ALTER TABLE admin_panel_audit ADD CONSTRAINT refuse_success CHECK (status <> 'success') NOT VALID");
  try {
    const lost = await ask(rootSession, { range: "all" });
    assert.equal(lost.statusCode, 503);
    assert.equal(lost.body.items, undefined);
  } finally {
    await ownerQuery("ALTER TABLE admin_panel_audit DROP CONSTRAINT refuse_success");
  }
  await getAdminPool().end();
  console.log("audit-search.integration.test.cjs: ok");
}

run().then(() => process.exit(0), (err) => { console.error(err); process.exit(1); });
