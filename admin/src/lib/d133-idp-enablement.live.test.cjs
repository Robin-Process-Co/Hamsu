/**
 * Ordinary-runtime IdP enablement check (fixture mode OFF).
 * Requires ADMIN_DB_URL, ADMIN_IDP_URL, and Keycloak admin credentials.
 * Creates a disposable IdP user + Admin session via SQL (not a public mint API).
 * Set HAMSU_ADMIN_IDP_LIVE_TEST=1 to run; otherwise exits 0 with SKIP.
 */
const assert = require("assert");
const { randomUUID } = require("crypto");
const path = require("path");

if (process.env.HAMSU_ADMIN_IDP_LIVE_TEST !== "1") {
  console.log("d133-idp-enablement.live.test.cjs: SKIP (HAMSU_ADMIN_IDP_LIVE_TEST!=1)");
  process.exit(0);
}

for (const k of ["ADMIN_DB_URL", "ADMIN_IDP_URL", "IDENTITY_DATABASE_URL", "IDENTITY_DATABASE_READ_URL"]) {
  if (!process.env[k]) {
    console.error(`d133-idp-enablement.live: missing ${k}`);
    process.exit(1);
  }
}

delete process.env.HAMSU_ADMIN_SESSION_TEST_FIXTURE;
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

async function masterToken() {
  const base = process.env.ADMIN_IDP_URL.replace(/\/$/, "");
  const user = process.env.KEYCLOAK_ADMIN_ADMIN_USER || "admin";
  const pass =
    process.env.KEYCLOAK_ADMIN_ADMIN_PASSWORD ||
    process.env.KEYCLOAK_ADMIN_PASSWORD ||
    "";
  const body = new URLSearchParams({
    grant_type: "password",
    client_id: "admin-cli",
    username: user,
    password: pass,
  });
  const res = await fetch(`${base}/realms/master/protocol/openid-connect/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) throw new Error(`master token ${res.status}`);
  const json = await res.json();
  return json.access_token;
}

async function run() {
  const { query, ensureAdminSchema, getAdminPool } = require("./admin-db.ts");
  const { ownerQuery } = require("./test-fixtures/admin-owner-db.cjs");
  const { loadSession, sessionCookieName } = require("./admin-auth-service.ts");
  const reportHandler = require("../pages/api/communications/registration-email-delivery.ts")
    .default;

  await ensureAdminSchema();
  const token = await masterToken();
  const base = process.env.ADMIN_IDP_URL.replace(/\/$/, "");
  const realm = "hamsu-admin";
  const username = `d133live_${randomUUID().slice(0, 8)}`;

  const create = await fetch(`${base}/admin/realms/${realm}/users`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      username,
      enabled: true,
      email: `${username}@example.test`,
      emailVerified: true,
      firstName: "D133",
      lastName: "Live",
    }),
  });
  if (create.status !== 201 && create.status !== 204) {
    throw new Error(`create user ${create.status}`);
  }
  const loc = create.headers.get("location") || "";
  const userId = loc.split("/").pop();
  assert.ok(userId);

  const sessionId = randomUUID();
  await require("./test-fixtures/mint-operator-session.cjs").registerOperatorForTests({ query }, { keycloakUserId: userId, username });
  await query(
    `INSERT INTO admin_auth_session (
       session_id, keycloak_user_id, state, created_at, last_activity_at,
       absolute_expires_at, revoked_at, username, principal_kind
     ) VALUES ($1,$2,'active',NOW(),NOW(),NOW() + INTERVAL '12 hours',NULL,$3,'operator')`,
    [sessionId, userId, username],
  );

  const loaded = await loadSession(sessionId);
  assert.ok(loaded);
  assert.equal(loaded.keycloakUserId, userId);

  // Disable in IdP
  const getUser = await fetch(`${base}/admin/realms/${realm}/users/${userId}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const user = await getUser.json();
  const put = await fetch(`${base}/admin/realms/${realm}/users/${userId}`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      id: userId,
      username: user.username,
      enabled: false,
      email: user.email,
      emailVerified: true,
      firstName: user.firstName || "D133",
      lastName: user.lastName || "Live",
      requiredActions: [],
    }),
  });
  assert.ok(put.ok || put.status === 204);

  const denied = await loadSession(sessionId);
  assert.equal(denied, null);
  const { rows } = await query(
    `SELECT revoked_at IS NOT NULL AS revoked FROM admin_auth_session WHERE session_id=$1`,
    [sessionId],
  );
  assert.equal(rows[0].revoked, true);

  const res = {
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
  await reportHandler(
    {
      method: "GET",
      query: {},
      body: {},
      headers: {
        cookie: `${sessionCookieName()}=${encodeURIComponent(sessionId)}`,
      },
      socket: { remoteAddress: "127.0.0.1" },
    },
    res,
  );
  assert.equal(res.statusCode, 401);

  // Cleanup IdP user
  await fetch(`${base}/admin/realms/${realm}/users/${userId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  await ownerQuery(`DELETE FROM admin_auth_session WHERE session_id=$1`, [sessionId]);
  await getAdminPool().end();
  console.log("d133-idp-enablement.live.test.cjs: ok");
}

run().catch(async (err) => {
  console.error(err);
  process.exit(1);
});
