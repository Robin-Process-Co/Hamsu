/**
 * Real-path singleton fail-closed: loginAdmin/ensureSingletonRow when IdP role
 * enumeration fails. Controlled IdP failure via module patch — not an operator login journey.
 * Requires ADMIN_DB_URL (disposable). Does not call live Keycloak.
 */
const assert = require("assert");
const { randomUUID } = require("crypto");
const path = require("path");

if (!process.env.ADMIN_DB_URL) {
  console.error("d133-singleton-failclosed: ADMIN_DB_URL required");
  process.exit(1);
}

process.env.ADMIN_SESSION_SECRET =
  process.env.ADMIN_SESSION_SECRET || "d133-integration-test-session-secret-32b";
// Must not rely on fixture mode for this test.
delete process.env.HAMSU_ADMIN_SESSION_TEST_FIXTURE;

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

function fakeAccessToken(sub, preferredUsername) {
  const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString(
    "base64url",
  );
  const payload = Buffer.from(
    JSON.stringify({ sub, preferred_username: preferredUsername }),
  ).toString("base64url");
  return `${header}.${payload}.x`;
}

async function run() {
  const idp = require("./admin-idp.ts");
  const originalList = idp.listSuperAdminUsers;
  const originalGrant = idp.passwordGrant;
  const originalFindByUsername = idp.findUserByUsername;
  const originalClearActions = idp.clearIdpRequiredActions;
  const originalVerify = idp.verifyAdminPassword;

  idp.listSuperAdminUsers = async function failingList() {
    throw Object.assign(new Error("Admin IdP super_admin role enumeration failed (503)"), {
      code: "IDP_SUPER_ADMIN_LIST_FAILED",
    });
  };
  idp.findUserByUsername = async function stubFind(username) {
    return {
      id: `ns-${Buffer.from(String(username)).toString("hex").slice(0, 12)}`,
      username: String(username),
      requiredActions: [],
    };
  };
  idp.clearIdpRequiredActions = async function stubClear() {};
  // Password acceptance is a separate call from role enumeration (current contract).
  // A successful password check must still not create a session when the singleton list fails.
  idp.verifyAdminPassword = async function passwordAccepted() {
    return { ok: true };
  };
  idp.passwordGrant = async function okGrant(input) {
    const uname = String(input?.username || "ordinary_user_ns");
    return {
      ok: true,
      tokens: {
        access_token: fakeAccessToken(
          `ns-${Buffer.from(uname).toString("hex").slice(0, 12)}`,
          uname,
        ),
        refresh_token: "CANARY_REFRESH_should_not_leak",
        expires_in: 60,
        token_type: "Bearer",
      },
    };
  };

  // Reload auth + login handler after IdP patch so property-access calls hit failingList.
  delete require.cache[require.resolve("./admin-auth-service.ts")];
  try {
    delete require.cache[require.resolve("../pages/api/auth/login.ts")];
  } catch {
    /* cold */
  }
  const { ensureSingletonRow, loginAdmin } = require("./admin-auth-service.ts");
  const { query, ensureAdminSchema, getAdminPool } = require("./admin-db.ts");
  const { ownerQuery } = require("./test-fixtures/admin-owner-db.cjs");
  const loginHandler = require("../pages/api/auth/login.ts").default;

  await ensureAdminSchema();

  async function countSingleton() {
    const { rows } = await query(
      `SELECT COUNT(*)::text AS c, COALESCE(MAX(keycloak_user_id),'') AS kid,
              COALESCE(MAX(username),'') AS uname
       FROM admin_super_admin_singleton WHERE singleton_key='super_admin'`,
    );
    return rows[0];
  }
  async function countSessions() {
    const { rows } = await query(`SELECT COUNT(*)::text AS c FROM admin_auth_session`);
    return Number(rows[0].c);
  }

  // --- Case A: empty Admin DB (no singleton) + IdP list failure ---
  await ownerQuery(`DELETE FROM admin_panel_audit`);
  await ownerQuery(`DELETE FROM admin_auth_session`);
  await ownerQuery(`DELETE FROM admin_super_admin_singleton`);
  const beforeA = await countSingleton();
  assert.equal(Number(beforeA.c), 0);

  let threw = false;
  try {
    await ensureSingletonRow({
      keycloakUserId: `ns-${randomUUID()}`,
      username: "ordinary_user_ns",
    });
  } catch (err) {
    threw = true;
    assert.equal(err.code, "IDP_SUPER_ADMIN_LIST_FAILED");
    assert.equal(String(err.message).includes("CANARY_REFRESH"), false);
  }
  assert.equal(threw, true);
  const afterEnsure = await countSingleton();
  assert.equal(Number(afterEnsure.c), 0);

  const loginResult = await loginAdmin({
    username: "ordinary_user_ns",
    password: "unused-because-mocked",
    ipAddress: "127.0.0.1",
  });
  assert.equal(loginResult.ok, false);
  assert.equal(loginResult.code, "IDP_SUPER_ADMIN_LIST_FAILED");
  assert.equal(JSON.stringify(loginResult).includes("CANARY_REFRESH"), false);
  assert.equal(Number((await countSingleton()).c), 0);
  assert.equal(await countSessions(), 0);

  const mockRes = () => ({
    statusCode: 200,
    body: null,
    headers: {},
    status(c) {
      this.statusCode = c;
      return this;
    },
    json(b) {
      this.body = b;
      return this;
    },
    setHeader(k, v) {
      this.headers[k] = v;
    },
    getHeader(k) {
      return this.headers[k];
    },
  });
  const res = mockRes();
  await loginHandler(
    {
      method: "POST",
      body: { username: "ordinary_user_ns", password: "x" },
      headers: {},
      socket: { remoteAddress: "127.0.0.1" },
    },
    res,
  );
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, "IDP_SUPER_ADMIN_LIST_FAILED");
  const setCookie = res.headers["Set-Cookie"] || res.headers["set-cookie"];
  const cookieStr = Array.isArray(setCookie) ? setCookie.join(";") : String(setCookie || "");
  assert.equal(/hamsu_admin_session=[^;]+/.test(cookieStr) && !/Max-Age=0/.test(cookieStr), false);
  assert.equal(Number((await countSingleton()).c), 0);
  assert.equal(await countSessions(), 0);

  const { rows: auditsA } = await query(
    `SELECT action, status, detail::text AS detail FROM admin_panel_audit
     WHERE action='admin.login' ORDER BY timestamp DESC LIMIT 5`,
  );
  assert.ok(auditsA.some((a) => a.status === "denied"));
  assert.equal(JSON.stringify(auditsA).includes("CANARY_REFRESH"), false);
  assert.equal(JSON.stringify(auditsA).includes("password"), false);

  // --- Case B: existing singleton unchanged on IdP list failure ---
  const saId = `sa-${randomUUID()}`;
  const saUser = `sa_${randomUUID().slice(0, 8)}`;
  await query(
    `INSERT INTO admin_super_admin_singleton (
       singleton_key, keycloak_user_id, username,
       password_changed_at, totp_verified_at, created_at, updated_at
     ) VALUES ('super_admin', $1, $2, NOW(), NOW(), NOW(), NOW())`,
    [saId, saUser],
  );
  const beforeB = await countSingleton();
  assert.equal(Number(beforeB.c), 1);
  assert.equal(beforeB.kid, saId);

  idp.findUserByUsername = async function stubOther() {
    return { id: `other-${randomUUID()}`, username: "other_admin", requiredActions: [] };
  };
  idp.passwordGrant = async function okGrantOther() {
    return {
      ok: true,
      tokens: {
        access_token: fakeAccessToken(`other-${randomUUID()}`, "other_admin"),
        expires_in: 60,
        token_type: "Bearer",
      },
    };
  };

  const loginB = await loginAdmin({
    username: "other_admin",
    password: "x",
    ipAddress: "127.0.0.1",
  });
  assert.equal(loginB.ok, false);
  assert.equal(loginB.code, "INVALID_CREDENTIALS", "somebody else is refused before the role is even asked for");
  const afterB = await countSingleton();
  assert.equal(Number(afterB.c), 1);
  assert.equal(afterB.kid, saId);
  assert.equal(afterB.uname, saUser);
  assert.equal(await countSessions(), 0);

  // DB unique singleton_key: cannot insert second row
  let dup = false;
  try {
    await query(
      `INSERT INTO admin_super_admin_singleton (
         singleton_key, keycloak_user_id, username,
         password_changed_at, totp_verified_at, created_at, updated_at
       ) VALUES ('super_admin', $1, 'dup', NOW(), NOW(), NOW(), NOW())`,
      [`dup-${randomUUID()}`],
    );
  } catch {
    dup = true;
  }
  assert.equal(dup, true);
  assert.equal(Number((await countSingleton()).c), 1);

  idp.verifyAdminPassword = async function identityUnavailable() {
    return { ok: false, code: "IDP_UNAVAILABLE" };
  };
  delete require.cache[require.resolve("./admin-auth-service.ts")];
  const { loginAdmin: loginWhenIdentityUnavailable } = require("./admin-auth-service.ts");
  const unavailable = await loginWhenIdentityUnavailable({
    username: "ordinary_user_ns",
    password: "x",
    ipAddress: "127.0.0.1",
  });
  assert.equal(unavailable.ok, false);
  assert.equal(unavailable.code, "IDP_UNAVAILABLE");
  assert.equal(JSON.stringify(unavailable).includes("CANARY_REFRESH"), false);
  assert.equal(await countSessions(), 0);
  assert.equal(Number((await countSingleton()).c), 1);

  idp.listSuperAdminUsers = originalList;
  idp.passwordGrant = originalGrant;
  idp.findUserByUsername = originalFindByUsername;
  idp.clearIdpRequiredActions = originalClearActions;
  idp.verifyAdminPassword = originalVerify;
  await getAdminPool().end();
  console.log("d133-singleton-failclosed.integration.test.cjs: ok");
}

run().catch(async (err) => {
  console.error(err);
  process.exit(1);
});
