/**
 * Operator contract with real Keycloak and Vault (D-161, D-163).
 * Started by infra/scripts/admin-operator-contract.integration.sh, which owns the containers.
 * Uses the Admin backend's exchange client, the delivered key file and the identity-service
 * authorization as built. Prints check names only, never a token or a secret.
 */
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { randomBytes, randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const { OPC_PREFIX: P, OPC_WORK: WORK, OPC_KC: KC, OPC_VAULT: VAULT } = process.env;
if (!P || !WORK || !KC || !VAULT || !process.env.ADMIN_DB_URL || !process.env.DATABASE_URL) {
  console.error("operator-contract.live.test.cjs: start it with infra/scripts/admin-operator-contract.integration.sh");
  process.exit(1);
}
const REPO = path.join(__dirname, "../../..");
const ISSUER = `${KC}/realms/hamsu-admin`;
const PANEL_SECRET = randomBytes(24).toString("hex");
const KEY_FILE = path.join(WORK, "signing-keys.json");
Object.assign(process.env, {
  ADMIN_IDP_URL: KC, ADMIN_OIDC_ISSUER: ISSUER, ADMIN_OIDC_CLIENT_ID: "hamsu-admin-panel", ADMIN_OIDC_CLIENT_SECRET: PANEL_SECRET,
  ADMIN_SESSION_SECRET: randomBytes(24).toString("hex"), ADMIN_PANEL_CLIENT_ID: "hamsu-admin-panel", ADMIN_SIGNING_KEYS_FILE: KEY_FILE,
  KYC_COMMAND_CLIENT_ID: "hamsu-admin-kyc-command", KYC_COMMAND_AUDIENCE: "hamsu-identity-kyc-command", SERVICE_NAME: "operator-contract-test",
  // Operators of this test have no reader client; loadSession skips its account lookup only.
  HAMSU_ADMIN_SESSION_TEST_FIXTURE: "1", HAMSU_APP_ENV: "test",
});
require("ts-node").register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});
const { query, ensureAdminSchema, getAdminPool } = require("./admin-db.ts");
const { seal } = require("./crypto-box.ts");
const { operatorToken, resetOperatorTokenCache, OperatorTokenRefused, OperatorTokenUnavailable } = require("./operator-token.ts");
const { loadSession } = require("./admin-auth-service.ts");
const shared = require(path.join(REPO, "packages/shared/dist/index.js"));
const identity = require(path.join(REPO, "services/identity-service/dist/admin-command.js"));
const { applyIdentitySchemaBootstrap } = require(path.join(REPO, "services/identity-service/dist/schema-bootstrap.js"));
const identityDb = require(path.join(REPO, "services/identity-service/dist/db.js"));

const docker = (...args) => execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const claimsOf = (t) => JSON.parse(Buffer.from(t.split(".")[1], "base64url"));
const kidOf = (t) => JSON.parse(Buffer.from(t.split(".")[0], "base64url")).kid;
const AUD = "hamsu-identity-kyc-command";
const REQUEST = { audience: AUD, scope: `${AUD}-aud`, fresh: true };

async function form(url, data) {
  const res = await fetch(url, { method: "POST", body: new URLSearchParams(data) });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
/** Keycloak admin API; a new administrator token per call, since rotation tests outlast one. */
async function kc(method, route, body) {
  const login = await form(`${KC}/realms/master/protocol/openid-connect/token`, {
    grant_type: "password", client_id: "admin-cli", username: "admin", password: process.env.OPC_KC_PASSWORD,
  });
  assert.equal(login.status, 200, "keycloak administrator sign-in");
  const res = await fetch(`${KC}/admin/realms/hamsu-admin${route}`, {
    method, headers: { authorization: `Bearer ${login.body.access_token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  assert.ok(res.ok, `${method} ${route.replace(/[0-9a-f-]{36}/g, "<id>")} ${res.status}`);
  return { body: text ? JSON.parse(text) : null, id: res.headers.get("location")?.split("/").pop() };
}
const clientOf = async (clientId) => (await kc("GET", `/clients?clientId=${clientId}`)).body[0];

/** Reads the file as the stand-in service sees it, and hands it to the validator of this process. */
function deliver() {
  fs.writeFileSync(KEY_FILE, docker("exec", `${P}-service`, "cat", "/run/admin-signing-keys/signing-keys.json"));
  return JSON.parse(fs.readFileSync(KEY_FILE, "utf8"));
}
async function until(what, limitSeconds, probe) {
  for (let i = 0; i < limitSeconds; i += 1) {
    const value = await probe();
    if (value) return value;
    await sleep(1000);
  }
  throw new Error(`timeout: ${what}`);
}
const deliveredWhen = (what, accept) => until(what, 60, () => {
  const doc = deliver();
  return accept(doc) ? doc : null;
});

async function serviceToken(clientId = "hamsu-admin-kyc-command") {
  const client = await clientOf(clientId);
  const { value } = (await kc("GET", `/clients/${client.id}/client-secret`)).body;
  const res = await form(`${ISSUER}/protocol/openid-connect/token`, { grant_type: "client_credentials", client_id: clientId, client_secret: value });
  assert.equal(res.status, 200, "service token");
  return res.body.access_token;
}
const outcome = (promise) => promise.then((c) => c.operatorId, (e) => {
  const code = e?.getResponse?.()?.code;
  if (!code) throw e;
  return code;
});
const headers = (service, operator, extra = {}) => ({ authorization: `Bearer ${service}`, "x-admin-operator-token": operator, ...extra });
const decide = (h) => outcome(identity.authorizeKeyedCommand({ "x-admin-permission": "kyc:decide", ...h }, "kyc.final_decision", "sensitive"));

async function createOperator(username, roles = []) {
  const { id } = await kc("POST", "/users", { username, enabled: true, email: `${username}@example.invalid`, emailVerified: true, firstName: "Test", lastName: "Operator" });
  const password = randomBytes(18).toString("base64url");
  await kc("PUT", `/users/${id}/reset-password`, { type: "password", value: password, temporary: false });
  if (roles.length) await kc("POST", `/users/${id}/role-mappings/realm`, await Promise.all(roles.map(async (r) => (await kc("GET", `/roles/${r}`)).body)));
  return { id, username, password };
}
async function signIn(user) {
  const res = await form(`${ISSUER}/protocol/openid-connect/token`, {
    grant_type: "password", client_id: "hamsu-admin-panel", client_secret: PANEL_SECRET, username: user.username, password: user.password, scope: "openid",
  });
  assert.equal(res.status, 200, "operator sign-in");
  const session = { sessionId: randomUUID(), keycloakUserId: user.id, username: user.username, state: "active", accessToken: res.body.access_token };
  await require("./test-fixtures/mint-operator-session.cjs").registerOperatorForTests({ query }, { keycloakUserId: user.id, username: user.username });
  await query(
    `INSERT INTO admin_auth_session (session_id, keycloak_user_id, state, created_at, last_activity_at, absolute_expires_at, username,
       access_token_ciphertext, refresh_token_ciphertext, principal_kind) VALUES ($1,$2,'active',NOW(),NOW(),NOW() + INTERVAL '1 hour',$3,$4,$5,'operator')`,
    [session.sessionId, user.id, user.username, seal(res.body.access_token), seal(res.body.refresh_token)],
  );
  return session;
}

const checks = [];
const check = (name, fn) => checks.push([name, fn]);
let alice, root, aliceSession, rootSession, service;

check("provisioned panel: exchange enabled, 60 s tokens, command scopes optional and never default", async () => {
  const panel = await clientOf("hamsu-admin-panel");
  assert.equal(panel.attributes["standard.token.exchange.enabled"], "true");
  assert.equal(panel.attributes["access.token.lifespan"], "60");
  const names = async (kind) => (await kc("GET", `/clients/${panel.id}/${kind}-client-scopes`)).body.map((s) => s.name);
  const optional = await names("optional");
  for (const api of [AUD, "hamsu-marketplace-command"]) assert.ok(optional.includes(`${api}-aud`), api);
  assert.equal((await names("default")).some((n) => n.endsWith("-aud")), false);
  await kc("PUT", `/clients/${panel.id}`, { ...panel, secret: PANEL_SECRET });
});
check("planes: a main-plane container cannot reach the Admin identity provider and cannot write the key file", () => {
  assert.throws(() => docker("exec", `${P}-service`, "curl", "-s", "-m", "5", "http://keycloak-admin:8080/realms/hamsu-admin"));
  assert.throws(() => docker("exec", "-u", "0", `${P}-service`, "sh", "-c", "echo x > /run/admin-signing-keys/signing-keys.json"));
});
check("delivered document: public members of the realm's current signing keys", async () => {
  const doc = deliver();
  const jwks = (await (await fetch(`${ISSUER}/protocol/openid-connect/certs`)).json()).keys.filter((k) => k.use === "sig");
  assert.deepEqual(doc.keys.map((k) => k.kid).sort(), jwks.map((k) => k.kid).sort());
  for (const key of doc.keys) assert.deepEqual(Object.keys(key).sort(), ["alg", "e", "kid", "kty", "n", "use"]);
});
check("Vault roles: the reader cannot write, neither role reaches another path", async () => {
  const login = async (dir) => {
    const read = (f) => fs.readFileSync(path.join(dir, f), "utf8").trim();
    const res = await fetch(`${VAULT}/v1/auth/approle/login`, { method: "POST", body: JSON.stringify({ role_id: read("role_id"), secret_id: read("secret_id") }) });
    return (await res.json()).auth.client_token;
  };
  const status = async (token, method, route, data) => (await fetch(`${VAULT}/v1/secret/data/${route}`, {
    method, headers: { "X-Vault-Token": token }, body: data ? JSON.stringify(data) : undefined,
  })).status;
  const reader = await login(process.env.OPC_READ_APPROLE);
  const publisher = await login(process.env.OPC_PUBLISH_APPROLE);
  const doc = "hamsu/admin-idp/signing-keys";
  assert.equal(await status(reader, "GET", doc), 200);
  assert.equal(await status(reader, "POST", doc, { options: { cas: 1 }, data: {} }), 403);
  assert.equal(await status(publisher, "DELETE", doc), 403);
  assert.equal(await status(publisher, "POST", doc, { data: {} }), 400, "check-and-set is required");
  for (const token of [reader, publisher]) assert.equal(await status(token, "GET", "dev/admin/kyc-command"), 403);
});
check("exchange: the operator token is for one API, one person, one minute", async () => {
  service = await serviceToken();
  const session = claimsOf(aliceSession.accessToken);
  assert.equal([].concat(session.aud ?? []).some((a) => a.endsWith("-command")), false, "a session token carries no command audience");
  const token = await operatorToken(aliceSession, REQUEST);
  const c = claimsOf(token);
  assert.deepEqual([c.sub, c.azp, [].concat(c.aud), c.sid], [alice.id, "hamsu-admin-panel", [AUD], session.sid]);
  assert.ok(c.exp - c.iat > 0 && c.exp - c.iat <= 60, `lifetime ${c.exp - c.iat}`);
  assert.equal(await decide(headers(service, token)), alice.id);
});
check("replay: a spent token is refused, a new one is accepted", async () => {
  const token = await operatorToken(aliceSession, REQUEST);
  assert.equal(await decide(headers(service, token)), alice.id);
  assert.equal(await decide(headers(service, token)), "OPERATOR_TOKEN_REPLAYED");
  assert.equal(await decide(headers(service, await operatorToken(aliceSession, REQUEST))), alice.id);
});
check("refused: session token, other API's token, missing token, stated operator, altered token, other service", async () => {
  const fresh = () => operatorToken(aliceSession, REQUEST);
  assert.equal(await decide(headers(service, aliceSession.accessToken)), "OPERATOR_TOKEN_INVALID");
  const market = await operatorToken(aliceSession, { audience: "hamsu-marketplace-command", scope: "hamsu-marketplace-command-aud", fresh: true });
  assert.equal(await decide(headers(service, market)), "OPERATOR_TOKEN_INVALID");
  assert.equal(await decide({ authorization: `Bearer ${service}`, "x-admin-operator-id": alice.id }), "OPERATOR_TOKEN_INVALID");
  assert.equal(await decide(headers(service, await fresh(), { "x-admin-operator-id": root.id })), "OPERATOR_MISMATCH");
  const [h, body, s] = (await fresh()).split(".");
  const altered = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url")), sub: root.id })).toString("base64url");
  assert.equal(await decide(headers(service, `${h}.${altered}.${s}`)), "OPERATOR_TOKEN_INVALID");
  assert.equal(await decide(headers(await serviceToken("hamsu-admin-market-command"), await fresh())), "COMMAND_AUTH_REQUIRED");
  assert.equal(await decide(headers(await fresh(), await fresh())), "COMMAND_CLIENT_REJECTED");
});
check("Super Admin role: support commands follow the role in the real exchanged token", async () => {
  const support = async (session) => outcome(identity.authorizeSuperAdminCommand(headers(service, await operatorToken(session, REQUEST), { "x-admin-super-admin": "true" }), "support.tickets.list", "read"));
  assert.equal(await support(rootSession), root.id);
  assert.equal(await support(aliceSession), "PERMISSION_KEY_NOT_APPROVED");
});
check("Super Admin role: once it is removed, the next command of the same open session is refused", async () => {
  const former = await createOperator("op-former-root", ["super_admin"]);
  const session = await signIn(former);
  const command = async () => outcome(identity.authorizeSuperAdminCommand(headers(service, await operatorToken(session, REQUEST), { "x-admin-super-admin": "true" }), "support.tickets.create", "sensitive"));
  assert.equal(await command(), former.id);
  await kc("DELETE", `/users/${former.id}/role-mappings/realm`, [(await kc("GET", "/roles/super_admin")).body]);
  assert.equal(await command(), "PERMISSION_KEY_NOT_APPROVED");
});
check("session renewal: parallel commands with an expired session token do not end the session", async () => {
  await query(`UPDATE admin_auth_session SET access_token_ciphertext = NULL WHERE session_id = $1`, [aliceSession.sessionId]);
  const expired = { ...aliceSession, accessToken: null };
  const tokens = await Promise.all([1, 2, 3, 4, 5, 6].map(() => operatorToken(expired, REQUEST)));
  assert.equal(new Set(tokens.map((t) => claimsOf(t).jti)).size, 6);
  await query(`UPDATE admin_auth_session SET access_token_ciphertext = NULL WHERE session_id = $1`, [aliceSession.sessionId]);
  assert.equal(claimsOf(await operatorToken(expired, REQUEST)).sub, alice.id, "the session is still alive");
});
/** Makes the stored session token look old, so that the next page read has to renew. */
const age = (sessionId) => {
  const old = Math.floor(Date.now() / 1000) - 600;
  const token = `e30.${Buffer.from(JSON.stringify({ iat: old, exp: old + 60 })).toString("base64url")}.x`;
  return query(`UPDATE admin_auth_session SET access_token_ciphertext = $2 WHERE session_id = $1`, [sessionId, seal(token)]);
};
const revoked = async (sessionId) => (await query(`SELECT revoked_at FROM admin_auth_session WHERE session_id = $1`, [sessionId])).rows[0].revoked_at !== null;
check("idle limit: page reads keep the identity provider's session alive, and silence still ends it", async () => {
  const realm = (await kc("GET", "")).body;
  // Keycloak refuses a client idle time above the realm's.
  await kc("PUT", "", { ssoSessionIdleTimeout: 8, clientSessionIdleTimeout: 8 });
  try {
    const reader = await signIn(await createOperator("op-reader"));
    const silent = await signIn(await createOperator("op-silent"));
    for (let i = 0; i < 6; i += 1) {
      await sleep(3000);
      await age(reader.sessionId);
      // A page asks for several things at once; the realm accepts each refresh token once.
      const loaded = await Promise.all([1, 2, 3].map(() => loadSession(reader.sessionId)));
      assert.ok(loaded.every(Boolean), `page read ${i + 1}`);
    }
    const session = await loadSession(reader.sessionId);
    assert.equal(claimsOf(await operatorToken(session, REQUEST)).sub, reader.keycloakUserId, "the first command after reading only");
    await age(silent.sessionId);
    assert.equal(await loadSession(silent.sessionId), null, "without activity the limit applies");
    assert.equal(await revoked(silent.sessionId), true);
  } finally {
    await kc("PUT", "", { ssoSessionIdleTimeout: realm.ssoSessionIdleTimeout, clientSessionIdleTimeout: realm.clientSessionIdleTimeout });
  }
});
check("page reads: a session ended at the identity provider ends in the panel; a refused panel client ends none", async () => {
  const user = await createOperator("op-signed-out");
  const session = await signIn(user);
  await age(session.sessionId);
  process.env.ADMIN_OIDC_CLIENT_SECRET = "not-the-secret";
  try {
    assert.ok(await loadSession(session.sessionId), "a misconfigured panel says nothing about the operator");
    await assert.rejects(operatorToken({ ...session, accessToken: null }, REQUEST), (e) => !(e instanceof OperatorTokenRefused));
    await assert.rejects(operatorToken(session, REQUEST), OperatorTokenUnavailable);
  } finally {
    process.env.ADMIN_OIDC_CLIENT_SECRET = PANEL_SECRET;
  }
  assert.equal(await revoked(session.sessionId), false);
  const other = await signIn(user);
  await kc("POST", `/users/${user.id}/logout`);
  await age(other.sessionId);
  assert.equal(await loadSession(other.sessionId), null);
  assert.equal(await revoked(other.sessionId), true);
});
check("suspension: a disabled operator gets no further token, and enabling alone revives nothing", async () => {
  const mallory = await createOperator("op-suspended");
  const session = await signIn(mallory);
  await operatorToken(session, REQUEST);
  await kc("PUT", `/users/${mallory.id}`, { enabled: false });
  await assert.rejects(operatorToken(session, REQUEST), OperatorTokenRefused);
  await kc("PUT", `/users/${mallory.id}`, { enabled: true });
  const ended = await signIn(mallory);
  await kc("POST", `/users/${mallory.id}/logout`);
  await assert.rejects(operatorToken(ended, REQUEST), OperatorTokenRefused, "a revoked identity-provider session");
});
check("rotation: passive key first, then active, then the old key is removed", async () => {
  service = await serviceToken();
  const before = await operatorToken(aliceSession, REQUEST);
  const oldKid = kidOf(before);
  const realmId = (await kc("GET", "")).body.id;
  const provider = { name: "rotation-test", providerId: "rsa-generated", providerType: "org.keycloak.keys.KeyProvider", parentId: realmId };
  const config = (active, priority) => ({ priority: [String(priority)], enabled: ["true"], active: [String(active)], algorithm: ["RS256"], keySize: ["2048"] });
  const { id } = await kc("POST", "/components", { ...provider, config: config(false, 50) });
  const known = new Set(deliver().keys.map((k) => k.kid));
  const doc = await deliveredWhen("passive key", (d) => d.keys.some((k) => !known.has(k.kid)) && d.keys.some((k) => k.kid === oldKid));
  const newKid = doc.keys.find((k) => !known.has(k.kid)).kid;
  assert.equal(kidOf(await operatorToken(aliceSession, REQUEST)), oldKid, "a passive key signs nothing");
  await kc("PUT", `/components/${id}`, { ...provider, id, config: config(true, 500) });
  const after = await until("token by the new key", 20, async () => {
    const t = await operatorToken(aliceSession, REQUEST);
    return kidOf(t) === newKid ? t : null;
  });
  assert.equal(await decide(headers(service, after)), alice.id, "the new key was already delivered: no gap");
  assert.equal(await decide(headers(service, await operatorToken(aliceSession, REQUEST))), alice.id);
  // The old key is withdrawn: its signatures stop as soon as the new set is read.
  const old = (await kc("GET", "/components?type=org.keycloak.keys.KeyProvider")).body.filter((c) => c.providerId === "rsa-generated" && c.id !== id);
  for (const c of old) await kc("PUT", `/components/${c.id}`, { ...c, config: { ...c.config, active: ["false"], enabled: ["false"] } });
  await deliveredWhen("old key withdrawn", (d) => !d.keys.some((k) => k.kid === oldKid) && d.keys.some((k) => k.kid === newKid));
  shared.resetAdminSigningKeys();
  assert.equal(await decide(headers(service, after)), "COMMAND_AUTH_REQUIRED", "the service token of the old key is refused");
  aliceSession = await signIn(alice);
  service = await serviceToken();
  assert.equal(await decide(headers(service, await operatorToken(aliceSession, REQUEST))), alice.id);
});
check("Vault outage: commands continue on the delivered keys, publishing recovers with a higher serial", async () => {
  const serial = deliver().serial;
  docker("stop", "-t", "2", `${P}-vault`);
  assert.equal(await decide(headers(await serviceToken(), await operatorToken(aliceSession, REQUEST))), alice.id);
  await until("publisher failure marker", 40, () => docker("logs", "--tail", "5", `${P}-publisher`).includes("admin_signing_keys_publish_failed"));
  docker("start", `${P}-vault`);
  const { unseal_keys_b64: [key] } = JSON.parse(fs.readFileSync(path.join(WORK, "private/init.json"), "utf8"));
  await until("unseal", 30, async () => {
    const res = await fetch(`${VAULT}/v1/sys/unseal`, { method: "PUT", body: JSON.stringify({ key }) }).catch(() => null);
    return res?.ok && (await res.json()).sealed === false;
  });
  await deliveredWhen("publication after recovery", (d) => d.serial > serial);
});
check("stale keys: 503 for a set older than a day, normal again with the next delivery", async () => {
  const doc = deliver();
  const call = async () => decide(headers(await serviceToken(), await operatorToken(aliceSession, REQUEST)));
  fs.writeFileSync(KEY_FILE, JSON.stringify({ ...doc, published_at: new Date(Date.now() - shared.KEY_STALE_MS - 60_000).toISOString() }));
  shared.resetAdminSigningKeys();
  assert.equal(await call(), "SIGNING_KEYS_STALE");
  deliver();
  shared.resetAdminSigningKeys();
  assert.equal(await call(), alice.id);
});
check("identity provider outage: no token, no command, and the Admin session is not ended", async () => {
  docker("stop", "-t", "2", `${P}-keycloak`);
  resetOperatorTokenCache();
  await age(aliceSession.sessionId);
  assert.ok(await loadSession(aliceSession.sessionId), "reading continues");
  await assert.rejects(operatorToken(aliceSession, REQUEST), (e) => e instanceof OperatorTokenUnavailable || !(e instanceof OperatorTokenRefused));
});

(async () => {
  await ensureAdminSchema();
  await identityDb.query("DROP SCHEMA public CASCADE");
  await identityDb.query("CREATE SCHEMA public");
  await applyIdentitySchemaBootstrap(path.join(REPO, "services/identity-service/flyway/sql"));
  let failed = 0;
  for (const [index, [name, fn]] of checks.entries()) {
    try {
      if (index === 1) {
        alice = await createOperator("op-alice");
        root = await createOperator("op-root", ["super_admin"]);
        aliceSession = await signIn(alice);
        rootSession = await signIn(root);
      }
      await fn();
      console.log(`ok   ${name}`);
    } catch (err) {
      failed += 1;
      // Assertion values may hold a code or an id, never a token; bounded anyway.
      console.log(`FAIL ${name}\n     ${String(err?.message ?? err).split("\n").slice(0, 12).join("\n     ").slice(0, 900)}`);
    }
  }
  console.log(`\n${checks.length - failed}/${checks.length} passed`);
  await getAdminPool().end();
  await identityDb.getPool().end();
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error(String(err?.message ?? err).slice(0, 500));
  process.exit(1);
});
