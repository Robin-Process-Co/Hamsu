/**
 * The panel while the Admin identity provider accepts connections and answers nothing, against a real
 * PostgreSQL. A stopped provider fails at once; a silent one is what makes requests wait.
 * Prints measured times. Synthetic accounts and tokens only.
 */
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const http = require("node:http");
const path = require("node:path");

if (!process.env.ADMIN_DB_URL) {
  console.error("admin-idp-outage.integration.test.cjs: ADMIN_DB_URL is required");
  process.exit(1);
}
delete process.env.HAMSU_ADMIN_SESSION_TEST_FIXTURE;
process.env.ADMIN_SESSION_SECRET ||= "synthetic-admin-session-secret-outage";
process.env.ADMIN_OIDC_CLIENT_SECRET = "synthetic";
require("ts-node").register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});

const jwt = (iat, exp) => `e30.${Buffer.from(JSON.stringify({ iat, exp, jti: randomUUID() })).toString("base64url")}.x`;
const now = () => Math.floor(Date.now() / 1000);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** `silent`: no answer. `normal`: at once. `slow`: after `release()`. */
let mode = "normal";
let release = () => {};
const signedOut = [];
const provider = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", async () => {
    const form = new URLSearchParams(raw);
    if (mode === "silent") return;
    if (req.url.endsWith("/logout")) {
      signedOut.push(form.get("refresh_token"));
      res.writeHead(204).end();
      return;
    }
    if (mode === "slow") await new Promise((resolve) => (release = resolve));
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ access_token: jwt(now(), now() + 900), refresh_token: `renewed-${randomUUID()}`, expires_in: 900, token_type: "Bearer" }));
  });
});

async function run() {
  await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
  process.env.ADMIN_IDP_URL = `http://127.0.0.1:${provider.address().port}`;
  process.env.ADMIN_OIDC_ISSUER = `${process.env.ADMIN_IDP_URL}/realms/hamsu-admin`;
  const { ensureAdminSchema, getAdminPool, query } = require("./admin-db.ts");
  const { ownerQuery } = require("./test-fixtures/admin-owner-db.cjs");
  const auth = require("./admin-auth-service.ts");
  const { passwordGrant } = require("./admin-idp.ts");
  const tokens = require("./operator-token.ts");
  const { seal } = require("./crypto-box.ts");
  await ensureAdminSchema();
  await ownerQuery("DELETE FROM admin_auth_session");
  await ownerQuery("DELETE FROM admin_super_admin_singleton");
  const rootId = randomUUID();
  await query(`INSERT INTO admin_super_admin_singleton (singleton_key, keycloak_user_id, username, password_changed_at, totp_verified_at, created_at, updated_at)
    VALUES ('super_admin', $1, 'hamsuadmin', NOW(), NOW(), NOW(), NOW())`, [rootId]);
  /** An active session whose provider token is due for renewal. */
  const session = async () => {
    const id = randomUUID();
    await query(`INSERT INTO admin_auth_session (session_id, keycloak_user_id, state, created_at, last_activity_at, absolute_expires_at, username, access_token_ciphertext, refresh_token_ciphertext, principal_kind)
      VALUES ($1, $2, 'active', NOW(), NOW(), NOW() + INTERVAL '12 hours', 'hamsuadmin', $3, $4, 'super_admin')`, [id, rootId, seal(jwt(now() - 900, now() - 60)), seal(`first-${id}`)]);
    return id;
  };
  const row = async (id) => (await query("SELECT revoked_at, access_token_ciphertext AS access FROM admin_auth_session WHERE session_id = $1", [id])).rows[0];
  const timed = async (fn) => {
    const start = Date.now();
    const value = await fn().catch((err) => err);
    return { ms: Date.now() - start, value };
  };
  /** Longest wait of an unrelated database read while `work` runs. */
  const whileRunning = async (work) => {
    let running = true;
    let longest = 0;
    const probe = (async () => {
      while (running) {
        longest = Math.max(longest, (await timed(() => query("SELECT 1"))).ms);
        await sleep(50);
      }
    })();
    const result = await work();
    running = false;
    await probe;
    return { result, longest };
  };
  const summary = (label, times) => console.log(`measured ${label}: ${times.join(" ")}`);
  const failures = [];
  const check = async (name, fn) => {
    try {
      await fn();
      console.log(`ok   ${name}`);
    } catch (err) {
      failures.push(name);
      console.log(`FAIL ${name}\n     ${String(err?.message ?? err).split("\n")[0]}`);
    }
  };

  const many = [];
  for (let i = 0; i < 20; i += 1) many.push(await session());

  await check("silent provider: page reads of 20 sessions leave the database free for everyone else", async () => {
    mode = "silent";
    const { result, longest } = await whileRunning(() => Promise.all(many.map((id) => timed(() => auth.loadSession(id)))));
    const times = result.map((r) => r.ms).sort((a, b) => a - b);
    summary("first page read of 20 sessions, ms (min, median, max)", [times[0], times[10], times[19]]);
    summary("longest unrelated database read, ms", [longest]);
    const again = (await Promise.all(many.map((id) => timed(() => auth.loadSession(id))))).map((r) => r.ms).sort((a, b) => a - b);
    summary("second page read of 20 sessions, ms (min, median, max)", [again[0], again[10], again[19]]);
    assert.ok(result.every((r) => r.value?.keycloakUserId === rootId), "reading continues");
    assert.ok(longest < 2_000, "an unrelated read does not wait for the provider");
    assert.ok(times[10] < 2_000, "most page reads do not wait");
    assert.ok(times[19] < 13_000, "no page read waits longer than one attempt");
    assert.ok(again[19] < 2_000, "one attempt a minute, not one per session");
  });

  await check("silent provider: sign-out ends the panel session at once and does not claim more", async () => {
    tokens.resetOperatorTokenCache();
    const id = await session();
    const loaded = await auth.loadSession((await session())) && { sessionId: id, keycloakUserId: rootId, username: "hamsuadmin", state: "active", accessToken: null };
    tokens.resetOperatorTokenCache();
    const reading = auth.loadSession(id); // holds a renewal of this very session
    await sleep(300);
    const leaving = timed(() => auth.logoutSession(loaded));
    const start = Date.now();
    while (!(await row(id)).revoked_at && Date.now() - start < 15_000) await sleep(25);
    summary("panel session revoked after, ms", [Date.now() - start]);
    const revokedAfter = Date.now() - start;
    const done = await leaving;
    summary("sign-out answered after, ms", [done.ms]);
    await reading;
    assert.ok(revokedAfter < 1_000, "revoked without waiting for the provider");
    assert.ok(done.ms < 7_000);
    assert.equal(done.value.identityProviderSignedOut, false);
    assert.equal(await auth.loadSession(id), null);
  });

  await check("silent provider: commands and password checks end with 'unavailable' in a bounded time", async () => {
    tokens.resetOperatorTokenCache();
    const id = await session();
    const [command, password] = await Promise.all([
      timed(() => tokens.operatorToken({ sessionId: id, keycloakUserId: rootId, username: "hamsuadmin", state: "active", accessToken: null }, { audience: "a", scope: "a-aud", fresh: true })),
      Promise.race([timed(() => passwordGrant({ username: "hamsuadmin", password: "synthetic" })), sleep(20_000).then(() => ({ ms: 20_000, value: "no answer within 20 s" }))]),
    ]);
    summary("command refused after, ms", [command.ms]);
    summary("password check answered after, ms", [password.ms]);
    assert.ok(command.value instanceof Error && !(command.value instanceof tokens.OperatorTokenRefused), "not a refusal of the operator");
    assert.ok(command.ms < 22_000);
    assert.equal((await row(id)).revoked_at, null, "the session is kept");
    assert.equal(password.value.code, "IDP_UNAVAILABLE");
    assert.ok(password.ms < 12_000);
  });

  await check("recovery: the next renewal works without a restart", async () => {
    mode = "normal";
    tokens.resetOperatorTokenCache(); // stands for the end of the one-minute pause
    const before = (await row(many[0])).access;
    const { ms, value } = await timed(() => auth.loadSession(many[0]));
    summary("page read after recovery, ms", [ms]);
    assert.equal(value.keycloakUserId, rootId);
    assert.notEqual((await row(many[0])).access, before, "renewed");
  });

  await check("sign-out during a renewal: the renewed session is ended at the provider too, never revived", async () => {
    tokens.resetOperatorTokenCache();
    const id = await session();
    mode = "slow";
    const reading = auth.loadSession(id);
    await sleep(300);
    const leaving = auth.logoutSession({ sessionId: id, keycloakUserId: rootId, username: "hamsuadmin", state: "active", accessToken: null });
    await sleep(300);
    release();
    assert.equal(await reading, null, "a read in progress ends with the session");
    await leaving;
    mode = "normal";
    assert.ok((await row(id)).revoked_at);
    assert.ok(signedOut.some((t) => t.startsWith("renewed-")), "the renewed token is signed out");
  });

  await check("password change during a renewal does not end the setup session", async () => {
    tokens.resetOperatorTokenCache();
    const id = await session();
    mode = "slow";
    const reading = auth.loadSession(id);
    await sleep(300);
    const cleared = query("UPDATE admin_auth_session SET access_token_ciphertext = NULL, refresh_token_ciphertext = NULL WHERE session_id = $1", [id]);
    await sleep(300);
    release();
    await Promise.all([reading, cleared]);
    mode = "normal";
    assert.equal((await row(id)).revoked_at, null);
    assert.equal((await row(id)).access, null, "the older token is not written back");
  });

  await check("a grant and its audit record exist together or not at all", async () => {
    const { grantPermission, revokePermission, SMTP_MANAGE } = require("./admin-rbac.ts");
    const actor = { sessionId: randomUUID(), keycloakUserId: rootId, username: "hamsuadmin", state: "active", accessToken: null };
    const grantee = randomUUID();
    const grant = () => grantPermission({ actor, granteeKeycloakUserId: grantee, permissionKey: SMTP_MANAGE });
    const active = async () => Number((await query("SELECT count(*) AS n FROM admin_permission_grant WHERE grantee_keycloak_user_id = $1 AND revoked_at IS NULL", [grantee])).rows[0].n);
    const withoutAudit = async (fn) => {
      await ownerQuery("ALTER TABLE admin_panel_audit RENAME TO admin_panel_audit_away");
      try {
        await assert.rejects(fn());
      } finally {
        await ownerQuery("ALTER TABLE admin_panel_audit_away RENAME TO admin_panel_audit");
      }
    };
    await withoutAudit(grant);
    assert.equal(await active(), 0);
    const { grantId } = await grant();
    await withoutAudit(() => revokePermission({ actor, grantId }));
    assert.equal(await active(), 1);
    await revokePermission({ actor, grantId });
    assert.equal(await active(), 0);
  });

  await check("password change: a failure after the new password was accepted is not a refusal", async () => {
    // The provider accepts the new password and then answers nothing more.
    const id = await session();
    const idp = require("./admin-idp.ts");
    const kept = { passwordGrant: idp.passwordGrant, resetUserPassword: idp.resetUserPassword, logoutAllUserSessions: idp.logoutAllUserSessions };
    Object.assign(idp, { passwordGrant: async () => ({ ok: true, tokens: {} }), resetUserPassword: async () => undefined, logoutAllUserSessions: async () => { throw new Error("silent"); } });
    try {
      const result = await auth.changePassword({ session: { sessionId: id, keycloakUserId: rootId, username: "hamsuadmin", state: "setup_password", accessToken: null }, currentPassword: "synthetic-current", newPassword: "synthetic-new-password" });
      assert.equal(result.code, "OUTCOME_UNKNOWN");
    } finally {
      Object.assign(idp, kept);
    }
  });

  await ownerQuery("DELETE FROM admin_auth_session");
  await ownerQuery("DELETE FROM admin_super_admin_singleton");
  provider.closeAllConnections();
  provider.close();
  await getAdminPool().end();
  console.log(failures.length ? `admin-idp-outage: ${failures.length} failed` : "admin-idp-outage.integration.test.cjs: ok");
  process.exit(failures.length ? 1 : 0);
}
run().catch((err) => {
  console.error(err);
  process.exit(1);
});
