/**
 * Sign-in of an operator, whose session it is, and the count of failed sign-ins, through the real
 * login route on a disposable database with the panel's own login. The identity provider is a stub.
 */
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");

if (!process.env.ADMIN_DB_URL) {
  console.error("admin-operator-sign-in: ADMIN_DB_URL required");
  process.exit(1);
}
delete process.env.HAMSU_ADMIN_SESSION_TEST_FIXTURE;
process.env.ADMIN_SESSION_SECRET ||= "synthetic-admin-session-secret-sign-in";
require("ts-node").register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});

const PASSWORD = "synthetic-password";
const CODE = "123456";
const users = new Map(); // username -> { id, enabled, needs }; needs: what the provider answers until the setup client changed the account
let supers = [];
let asked = 0;
const setupCalls = [];
const jwt = (payload) => `e30.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.x`;

async function run() {
  const idp = require("./admin-idp.ts");
  idp.verifyAdminPassword = async ({ username, password }) => {
    asked += 1;
    return users.has(username) && password === PASSWORD ? { ok: true } : { ok: false, code: "INVALID_CREDENTIALS" };
  };
  idp.passwordGrant = async ({ username, password, totp }) => {
    if (!users.has(username) || password !== PASSWORD || (totp && totp !== CODE)) return { ok: false, code: "INVALID_CREDENTIALS", message: "" };
    const { needs } = users.get(username);
    if (needs === "SETUP_REQUIRED" || (needs === "TOTP_REQUIRED" && !totp)) return { ok: false, code: needs, message: "" };
    return { ok: true, tokens: { access_token: jwt({ sub: users.get(username).id, preferred_username: username }) } };
  };
  idp.findUserByUsername = async (username) => (users.has(username) ? { id: users.get(username).id, username } : null);
  idp.findUserById = async (id) => {
    for (const [username, u] of users) if (u.id === id) return { id, username, enabled: u.enabled };
    return null;
  };
  idp.listSuperAdminUsers = async () => supers;
  for (const name of ["clearIdpRequiredActions", "deleteOtpCredentials", "resetUserPassword", "putOtpCredential"]) {
    idp[name] = async (id) => {
      setupCalls.push(name);
      for (const u of users.values()) if (u.id === id) u.needs = null;
    };
  }
  const { ensureAdminSchema, getAdminPool, query } = require("./admin-db.ts");
  const { ownerQuery } = require("./test-fixtures/admin-owner-db.cjs");
  const { registerOperatorForTests } = require("./test-fixtures/mint-operator-session.cjs");
  const { loadSession } = require("./admin-auth-service.ts");
  const { sessionIsSuperAdminSingleton, resolveAdminPermissions } = require("./admin-rbac.ts");
  const loginRoute = require("../pages/api/auth/login.ts").default;
  await ensureAdminSchema();
  const started = (await query("SELECT NOW() AS at")).rows[0].at;
  for (const t of ["admin_auth_session", "admin_login_challenge", "admin_login_throttle", "admin_super_admin_singleton"]) await ownerQuery(`DELETE FROM ${t}`);

  const post = async (body, ip = "192.0.2.10") => {
    const res = { headers: {}, getHeader(k) { return this.headers[k]; }, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await loginRoute({ method: "POST", body, headers: {}, socket: { remoteAddress: ip } }, res);
    res.session = /hamsu_admin_session=([0-9a-f-]{36})/.exec(String(res.headers["Set-Cookie"] || ""))?.[1];
    return res;
  };
  const signIn = async (username) => {
    const first = await post({ username, password: PASSWORD });
    assert.deepEqual([first.code, first.body.require_totp, first.session], [200, true, undefined], username);
    return post({ totp: CODE, challengeId: first.body.challenge_id });
  };
  const person = (username) => { users.set(username, { id: randomUUID(), enabled: true }); return users.get(username).id; };
  const lastDenial = async () => (await query("SELECT detail->>'code' AS code FROM admin_panel_audit WHERE action = 'admin.login' AND status = 'denied' ORDER BY timestamp DESC LIMIT 1")).rows[0]?.code;
  const singletons = async () => (await query("SELECT keycloak_user_id FROM admin_super_admin_singleton")).rows.map((r) => r.keycloak_user_id);
  const refused = async (username, reason) => {
    const res = await post({ username, password: PASSWORD });
    const wrong = await post({ username: `nobody-${randomUUID()}`, password: "x" });
    assert.deepEqual([res.code, res.body], [wrong.code, wrong.body], "the same answer as for a wrong password");
    assert.equal(res.session, undefined);
    assert.equal(await lastDenial(), reason);
  };

  // No Super Admin yet: an operator, and somebody without the role, do not become one.
  const op = `op-${randomUUID().slice(0, 8)}`;
  const opId = person(op);
  await registerOperatorForTests({ query }, { keycloakUserId: opId, username: op });
  const stranger = `st-${randomUUID().slice(0, 8)}`;
  person(stranger);
  const answers = ["SETUP_REQUIRED", "TOTP_REQUIRED"];
  const enter = async (username, needs) => { users.get(username).needs = needs; return post({ username, password: PASSWORD }); };
  for (const needs of [null, ...answers]) assert.equal((await enter(stranger, needs)).code, 403, `stranger ${needs}`);
  assert.equal((await signIn(op)).code, 200);
  for (const needs of answers) {
    const step = await enter(op, needs);
    assert.equal(step.body.require_totp, true);
    if (needs === "SETUP_REQUIRED") {
      assert.equal((await post({ totp: CODE, challengeId: step.body.challenge_id })).code, 401);
      assert.equal((await post({ username: op, password: PASSWORD, totp: CODE })).code, 401);
    }
  }
  users.get(op).needs = null;
  assert.deepEqual(setupCalls, [], "nobody else's account is changed at the provider");
  assert.deepEqual(await singletons(), []);
  const rootId = person("sign-in-root");
  supers = [{ id: rootId, username: "sign-in-root" }];
  // Another person stays out while the holder of the role has not signed in yet.
  assert.equal((await enter(stranger, "TOTP_REQUIRED")).code, 403);
  assert.deepEqual(setupCalls, []);
  users.get(stranger).needs = null;
  for (const [needs, call] of [["SETUP_REQUIRED", "clearIdpRequiredActions"], ["TOTP_REQUIRED", "deleteOtpCredentials"]]) {
    await ownerQuery("DELETE FROM admin_super_admin_singleton");
    assert.equal((await enter("sign-in-root", needs)).body.state, "setup_password", needs);
    assert.deepEqual(setupCalls.splice(0), [call], "the first Super Admin's own setup still works");
  }
  assert.deepEqual(await singletons(), [rootId]);
  await query("UPDATE admin_super_admin_singleton SET password_changed_at = NOW(), totp_verified_at = NOW()");

  // Each session belongs to its principal, and an operator holds nothing without a grant.
  const root = await loadSession((await signIn("sign-in-root")).session);
  const operatorSession = (await signIn(op)).session;
  const operator = await loadSession(operatorSession);
  assert.deepEqual([operator.keycloakUserId, operator.username, operator.state], [opId, op, "active"]);
  assert.deepEqual([await sessionIsSuperAdminSingleton(root), await sessionIsSuperAdminSingleton(operator)], [true, false]);
  assert.deepEqual(await resolveAdminPermissions(operator), []);
  const kinds = async (id) => (await query("SELECT principal_kind AS k FROM admin_auth_session WHERE session_id = $1", [id])).rows[0].k;
  assert.deepEqual([await kinds(root.sessionId), await kinds(operatorSession)], ["super_admin", "operator"]);

  // A user of the provider without an account here, and a session that does not say whose it is.
  await refused(stranger, "UNKNOWN_ADMIN_PRINCIPAL");
  for (const kind of [null, "operator"]) {
    const id = randomUUID();
    await query(`INSERT INTO admin_auth_session (session_id, keycloak_user_id, state, created_at, last_activity_at, absolute_expires_at, principal_kind)
      VALUES ($1, $2, 'active', NOW(), NOW(), NOW() + INTERVAL '1 hour', $3)`, [id, rootId, kind]);
    assert.equal(await loadSession(id), null, `kind ${kind}`);
  }

  // The registry decides on every request, and a reactivation does not bring the old session back.
  const move = (sql) => query(`UPDATE admin_operator_account SET ${sql}, version = version + 1, updated_at = NOW() WHERE keycloak_user_id = $1`, [opId]);
  const half = await post({ username: op, password: PASSWORD });
  await move("status = 'suspended', status_before_suspension = 'active', status_reason = 'test'");
  assert.equal(await loadSession(operatorSession), null);
  assert.equal((await post({ totp: CODE, challengeId: half.body.challenge_id })).code, 401, "suspended between password and code");
  await refused(op, "OPERATOR_NOT_ACTIVE");
  await move("status = 'active', status_before_suspension = NULL");
  assert.equal(await loadSession(operatorSession), null);
  assert.equal((await signIn(op)).code, 200);
  // Setup steps need a client that does not exist yet; the Super Admin's setup client is never used for an operator.
  await move("status = 'setup_password', password_changed_at = NULL, totp_verified_at = NULL, temp_credential_expires_at = NOW() + INTERVAL '1 day'");
  await refused(op, "OPERATOR_NOT_ACTIVE");
  assert.deepEqual(setupCalls, []);

  // A refused person's correct password is counted too, so the wait does not tell that it was correct.
  await ownerQuery("DELETE FROM admin_login_throttle");
  for (let i = 0; i < 5; i += 1) assert.equal((await post({ username: stranger, password: PASSWORD })).code, 401);
  assert.equal((await post({ username: stranger, password: PASSWORD })).code, 429);

  // Failed sign-ins: five, then no question to the provider; another address and another name are not affected.
  await ownerQuery("DELETE FROM admin_login_throttle");
  const fail = (username, ip) => post({ username, password: "wrong" }, ip);
  for (let i = 0; i < 5; i += 1) assert.equal((await fail("sign-in-root", "192.0.2.1")).code, 401);
  const before = asked;
  const early = await post({ username: " Sign-In-Root ", password: PASSWORD }, "192.0.2.1");
  assert.deepEqual([early.code, early.body.code, asked], [429, "LOGIN_THROTTLED", before]);
  assert.ok(Number(early.headers["Retry-After"]) > 0 && Number(early.headers["Retry-After"]) <= 60);
  assert.equal((await post({ username: "sign-in-root", password: PASSWORD }, "192.0.2.2")).code, 200);
  assert.equal((await fail("somebody", "192.0.2.1")).code, 401);
  const row = async () => (await query("SELECT failures, EXTRACT(EPOCH FROM blocked_until - NOW())::int AS wait FROM admin_login_throttle WHERE source_ip = '192.0.2.1' ORDER BY failures DESC LIMIT 1")).rows[0];
  // The wait grows, ends at 15 minutes, and a code step counts like a password step.
  const set = (sql) => ownerQuery(`UPDATE admin_login_throttle SET ${sql} WHERE source_ip = '192.0.2.1' AND failures > 1`);
  await set("failures = 9, blocked_until = NULL");
  const step = await post({ username: "sign-in-root", password: PASSWORD }, "192.0.2.1");
  assert.equal((await post({ totp: "000000", challengeId: step.body.challenge_id }, "192.0.2.1")).code, 401);
  let now = await row();
  assert.ok(now.failures === 10 && now.wait > 100 && now.wait <= 120, JSON.stringify(now));
  assert.equal((await post({ totp: CODE, challengeId: step.body.challenge_id }, "192.0.2.1")).code, 429);
  await set("failures = 500, blocked_until = NULL");
  await fail("sign-in-root", "192.0.2.1");
  now = await row();
  assert.ok(now.wait > 880 && now.wait <= 900, JSON.stringify(now));
  // A correct password alone does not clear the count; the complete sign-in does. So do 12 hours.
  await set("blocked_until = NULL");
  const again = await post({ username: "sign-in-root", password: PASSWORD }, "192.0.2.1");
  assert.equal((await row()).failures, 501);
  assert.equal((await post({ totp: CODE, challengeId: again.body.challenge_id }, "192.0.2.1")).code, 200);
  assert.equal((await query("SELECT max(failures) AS n FROM admin_login_throttle WHERE source_ip = '192.0.2.1'")).rows[0].n, 1);
  // Forgotten rows are used again, and no typed name can be read or recomputed without the key.
  const rows = async () => Number((await query("SELECT count(*) AS n FROM admin_login_throttle")).rows[0].n);
  await ownerQuery("UPDATE admin_login_throttle SET last_failure_at = NOW() - INTERVAL '13 hours'");
  const size = await rows();
  await fail("one-more", "192.0.2.77");
  assert.equal(await rows(), size);
  assert.equal((await query("SELECT count(*)::int AS n FROM admin_login_throttle WHERE username_sha256 = encode(sha256('one-more'), 'hex')")).rows[0].n, 0);

  // A failed sign-in is recorded for the account with that user name, and otherwise for nobody.
  const actorOf = async (username) => {
    await fail(username, `198.51.100.${(actorOf.calls = (actorOf.calls || 0) + 1)}`);
    return (await query("SELECT admin_actor_id AS id FROM admin_panel_audit WHERE action = 'admin.login' ORDER BY timestamp DESC LIMIT 1")).rows[0].id;
  };
  assert.deepEqual([await actorOf("Sign-In-Root"), await actorOf(op), await actorOf("Synthetic Text 9")], [rootId, opId, "unknown"]);
  const ids = [...users.values()].map((u) => u.id).concat("unknown", "unauthenticated");
  assert.equal((await query("SELECT count(*)::int AS n FROM admin_panel_audit WHERE action = 'admin.login' AND timestamp >= $1 AND admin_actor_id <> ALL($2::text[])", [started, ids])).rows[0].n, 0);

  await ownerQuery("DELETE FROM admin_auth_session");
  await ownerQuery("DELETE FROM admin_super_admin_singleton");
  await ownerQuery("DELETE FROM admin_login_throttle");
  await getAdminPool().end();
  console.log("admin-operator-sign-in.integration.test.cjs: ok");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
