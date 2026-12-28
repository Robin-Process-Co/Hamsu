/**
 * Admin identity clients with a real Keycloak and Vault (D-164): the application's own functions work
 * without the realm administrator, and Keycloak itself refuses everything beyond them.
 * Started by infra/scripts/admin-operator-contract.integration.sh, which owns the containers.
 * Prints check names only, never a token, password or secret.
 */
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { createHmac, randomBytes, randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const { OPC_WORK: WORK, OPC_KC: KC, OPC_VAULT: VAULT, OPC_KC_PASSWORD, OPC_SINGLETON: ROOT_ID, OPC_RUNTIME_TOKEN } = process.env;
if (!WORK || !KC || !VAULT || !OPC_KC_PASSWORD || !ROOT_ID || !OPC_RUNTIME_TOKEN) {
  console.error("admin-idp-clients.live.test.cjs: start it with infra/scripts/admin-operator-contract.integration.sh");
  process.exit(1);
}
const FILES = { reader: path.join(WORK, "private/idp-reader"), setup: path.join(WORK, "private/idp-setup") };
const IDS = { reader: "hamsu-admin-idp-reader", setup: "hamsu-admin-singleton-setup" };
Object.assign(process.env, {
  ADMIN_IDP_URL: KC, ADMIN_OIDC_ISSUER: `${KC}/realms/hamsu-admin`, ADMIN_OIDC_CLIENT_ID: "hamsu-admin-panel",
  ADMIN_SESSION_SECRET: randomBytes(24).toString("hex"),
  ADMIN_IDP_READER_SECRET_FILE: FILES.reader, ADMIN_IDP_SETUP_SECRET_FILE: FILES.setup,
});
require("ts-node").register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});
const idp = require("./admin-idp.ts");
const { query, ensureAdminSchema } = require("./admin-db.ts");
const { ownerQuery } = require("./test-fixtures/admin-owner-db.cjs");
const auth = require("./admin-auth-service.ts");
const { operatorToken } = require("./operator-token.ts");

const password = () => randomBytes(18).toString("base64url");
async function token(realm, data) {
  const res = await fetch(`${KC}/realms/${realm}/protocol/openid-connect/token`, { method: "POST", body: new URLSearchParams(data) });
  return { status: res.status, value: (await res.json().catch(() => ({}))).access_token };
}
async function call(bearer, method, route, body) {
  const res = await fetch(`${KC}/admin/realms/hamsu-admin${route}`, {
    method, headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  return { status: res.status, body: parsed, id: res.headers.get("location")?.split("/").pop() };
}
/** Realm administrator of the test, never available to the application code under test. */
async function root(method, route, body) {
  const login = await token("master", { grant_type: "password", client_id: "admin-cli", username: "admin", password: OPC_KC_PASSWORD });
  const res = await call(login.value, method, route, body);
  assert.ok(res.status < 300, `${method} ${route.replace(/[0-9a-f-]{36}/g, "<id>")} ${res.status}`);
  return res;
}
const as = async (kind) => (await token("hamsu-admin", { grant_type: "client_credentials", client_id: IDS[kind], client_secret: fs.readFileSync(FILES[kind], "utf8") })).value;
const status = async (bearer, ...rest) => (await call(bearer, ...rest)).status;
const vaultRead = (route) => fetch(`${VAULT}/v1/secret/data/${route}`, { headers: { "X-Vault-Token": OPC_RUNTIME_TOKEN } });
async function fetchSecrets() {
  for (const [kind, route] of [["reader", "dev/admin/idp-reader"], ["setup", "dev/admin/idp-singleton-setup"]]) {
    const res = await vaultRead(route);
    assert.equal(res.status, 200, route);
    fs.writeFileSync(FILES[kind], (await res.json()).data.data.client_secret, { mode: 0o600 });
  }
}
const credentials = async () => (await root("GET", `/users/${ROOT_ID}/credentials`)).body.map((c) => c.type);
const signIn = (value) => idp.passwordGrant({ username: "hamsuadmin", password: value });

const provision = (...args) => execFileSync("bash", [path.join(__dirname, "../../../infra/scripts/admin-idp-clients-provision.sh"), ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const checks = [];
const check = (name, fn) => checks.push([name, fn]);
let operator, current, superRole;

check("not configured: every call fails closed, also with a realm administrator password in the environment", async () => {
  process.env.KEYCLOAK_ADMIN_ADMIN_PASSWORD = OPC_KC_PASSWORD;
  await assert.rejects(idp.listSuperAdminUsers(), { code: "ADMIN_IDP_CLIENT_UNCONFIGURED" });
  await assert.rejects(idp.resetUserPassword(ROOT_ID, password()), { code: "ADMIN_IDP_CLIENT_UNCONFIGURED" });
  delete process.env.KEYCLOAK_ADMIN_ADMIN_PASSWORD;
});
check("delivery: the Admin runtime role reads both secrets from Vault and no other identity path", async () => {
  await fetchSecrets();
  assert.equal((await vaultRead("hamsu/admin-idp/signing-keys")).status, 403);
  const secretOf = async (clientId) => {
    const client = (await root("GET", `/clients?clientId=${clientId}`)).body[0];
    return (await root("GET", `/clients/${client.id}/client-secret`)).body.value;
  };
  process.env.ADMIN_OIDC_CLIENT_SECRET = await secretOf("hamsu-admin-panel");
  process.env.ADMIN_OIDC_PASSWORD_CHECK_CLIENT_SECRET = await secretOf("hamsu-admin-password-check");
  operator = (await root("POST", "/users", { username: "op-isolation", enabled: true, email: "op-isolation@example.invalid", emailVerified: true, firstName: "T", lastName: "O" })).id;
  superRole = (await root("GET", "/roles/super_admin")).body;
});
check("reader: finds accounts and exactly one Super Admin", async () => {
  assert.deepEqual((await idp.listSuperAdminUsers()).map((u) => u.id), [ROOT_ID]);
  assert.equal((await idp.findUserByUsername("hamsuadmin")).id, ROOT_ID);
  assert.equal((await idp.findUserById(operator)).enabled, true);
  assert.equal(await idp.findUserById("00000000-0000-4000-8000-000000000000"), null);
});
check("reader: Keycloak refuses every change", async () => {
  const t = await as("reader");
  const refused = [
    await status(t, "PUT", `/users/${operator}`, { firstName: "X" }),
    await status(t, "PUT", `/users/${ROOT_ID}/reset-password`, { type: "password", value: password(), temporary: false }),
    await status(t, "POST", `/users/${operator}/role-mappings/realm`, [superRole]),
    await status(t, "POST", `/users/${ROOT_ID}/logout`),
    await status(t, "DELETE", `/users/${operator}`),
    await status(t, "POST", "/users", { username: "op-stray" }),
    await status(t, "PUT", "", { bruteForceProtected: false }),
  ];
  assert.deepEqual(refused, Array(7).fill(403));
});
check("setup: the Super Admin's password changes, and the old one stops working", async () => {
  const first = password();
  await idp.resetUserPassword(ROOT_ID, first);
  assert.equal((await signIn(first)).ok, true);
  current = password();
  await idp.resetUserPassword(ROOT_ID, current);
  assert.equal((await signIn(first)).ok, false);
  assert.equal((await signIn(current)).ok, true);
});
check("password policy: short, equal to the username and recently used passwords are refused", async () => {
  for (const refused of ["Short-1", "hamsuadmin", current]) {
    await assert.rejects(idp.resetUserPassword(ROOT_ID, refused), { code: "PASSWORD_POLICY" });
  }
  assert.equal((await signIn(current)).ok, true);
});
check("setup: required actions are cleared, TOTP is registered, replaced and removed", async () => {
  await root("PUT", `/users/${ROOT_ID}`, { requiredActions: ["UPDATE_PASSWORD"] });
  await idp.clearIdpRequiredActions(ROOT_ID);
  assert.deepEqual((await root("GET", `/users/${ROOT_ID}`)).body.requiredActions, []);
  await idp.putOtpCredential(ROOT_ID, "JBSWY3DPEHPK3PXP");
  await idp.putOtpCredential(ROOT_ID, "JBSWY3DPEHPK3PXQ");
  assert.equal((await credentials()).filter((t) => t === "otp").length, 1);
  assert.equal((await signIn(current)).ok, false, "password alone is no longer enough");
  await idp.deleteOtpCredentials(ROOT_ID);
  assert.equal((await credentials()).includes("otp"), false);
  assert.deepEqual((await idp.listSuperAdminUsers()).map((u) => u.id), [ROOT_ID], "the role is untouched");
});
check("setup: signing out ends the refresh token", async () => {
  const grant = await signIn(current);
  await idp.logoutAllUserSessions(ROOT_ID);
  assert.equal(await idp.refreshGrant(grant.tokens.refresh_token), null);
});
/** The code an authenticator app shows for a base32 secret (RFC 6238). */
function totpCode(secret) {
  const bits = [...secret].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const mac = createHmac("sha1", key).update(counter).digest();
  return String((mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1e6).padStart(6, "0");
}
check("after setup the setup client is closed: no token, no change to the Super Admin, sign-in unaffected", async () => {
  const issued = await as("setup");
  await idp.putOtpCredential(ROOT_ID, "JBSWY3DPEHPK3PXP");
  assert.match(provision(), /setup_open=false/);
  assert.equal(await as("setup"), undefined);
  assert.ok([401, 403].includes(await status(issued, "DELETE", `/users/${ROOT_ID}`)), "an earlier token is refused too");
  await assert.rejects(idp.resetUserPassword(ROOT_ID, password()), /sign-in failed/);
  assert.equal((await idp.findUserById(ROOT_ID)).enabled, true);
  assert.equal((await idp.passwordGrant({ username: "hamsuadmin", password: current, totp: totpCode("JBSWY3DPEHPK3PXP") })).ok, true);
  // The recovery that follows opens it again, or its setup could not finish.
});
check("recovery and setup: random temporary password, new password, TOTP, and the first command of the same session", async () => {
  await ensureAdminSchema();
  await query(`INSERT INTO admin_super_admin_singleton (singleton_key, keycloak_user_id, username, password_changed_at, totp_verified_at, created_at, updated_at)
    VALUES ('super_admin', $1, 'hamsuadmin', NOW(), NOW(), NOW(), NOW())`, [ROOT_ID]);
  const outDir = path.join(WORK, "private/recovery");
  execFileSync("node", [path.join(__dirname, "../../../scripts/admin-recover.mjs")], {
    stdio: ["ignore", "pipe", "pipe"],
    env: { PATH: process.env.PATH, ADMIN_IDP_URL: KC, ADMIN_DB_URL: process.env.ADMIN_DB_URL, HAMSU_APP_ENV: "development", ADMIN_RECOVERY_OUT_DIR: outDir, KEYCLOAK_ADMIN_ADMIN_PASSWORD: OPC_KC_PASSWORD },
  });
  const temporary = fs.readFileSync(path.join(outDir, fs.readdirSync(outDir)[0]), "utf8").match(/^temporary_password=(.*)$/m)[1];
  assert.ok(temporary.length >= 14 && temporary !== "hamsuadmin", "a random password, in development too");
  assert.equal((await signIn(current)).ok, false, "the previous password no longer works");

  const login = await auth.loginAdmin({ username: "hamsuadmin", password: temporary, ipAddress: null });
  assert.deepEqual([login.ok, login.code, login.state], [true, undefined, "setup_password"]);
  const session = () => auth.loadSession(login.sessionId);
  current = password();
  // Another tab keeps reading while the password changes; it must not end the setup.
  let changing = true;
  const readings = (async () => { while (changing) await session(); })();
  assert.deepEqual(await auth.changePassword({ session: await session(), currentPassword: temporary, newPassword: current }), { ok: true });
  changing = false;
  await readings;
  assert.equal((await signIn(temporary)).ok, false);
  assert.equal((await session()).state, "setup_totp");
  const { secret } = await auth.startTotpEnrollment(await session());
  assert.deepEqual(await auth.verifyTotpEnrollment({ session: await session(), code: totpCode(secret) }), { ok: true });
  const active = await session();
  assert.equal(active.state, "active");
  const command = await operatorToken(active, { audience: "hamsu-identity-kyc-command", scope: "hamsu-identity-kyc-command-aud", fresh: true });
  assert.equal(JSON.parse(Buffer.from(command.split(".")[1], "base64url")).sub, ROOT_ID);
  assert.equal((await signIn(current)).ok, false, "a new sign-in needs the authenticator");

  // Sign-out: the panel session and the identity provider's session both end, renewed or not.
  await query("UPDATE admin_auth_session SET access_token_ciphertext = NULL WHERE session_id = $1", [login.sessionId]);
  await Promise.all([session(), auth.logoutSession(active)]);
  assert.equal(await session(), null);
  assert.deepEqual((await root("GET", `/users/${ROOT_ID}/sessions`)).body, [], "no session is left at the identity provider");

  // An outage refuses an operator's request without ending the operator's session.
  const waiting = randomUUID();
  await require("./test-fixtures/mint-operator-session.cjs").registerOperatorForTests({ query }, { keycloakUserId: operator, username: "op-isolation" });
  await query(`INSERT INTO admin_auth_session (session_id, keycloak_user_id, state, created_at, last_activity_at, absolute_expires_at, username, principal_kind)
    VALUES ($1, $2, 'active', NOW(), NOW(), NOW() + INTERVAL '1 hour', 'op-isolation', 'operator')`, [waiting, operator]);
  process.env.ADMIN_IDP_URL = "http://127.0.0.1:9";
  assert.equal(await auth.loadSession(waiting), null);
  process.env.ADMIN_IDP_URL = KC;
  assert.equal((await auth.loadSession(waiting)).keycloakUserId, operator);
  await ownerQuery("DELETE FROM admin_auth_session WHERE session_id = $1", [waiting]);

  await idp.deleteOtpCredentials(ROOT_ID);
  await ownerQuery("DELETE FROM admin_auth_session WHERE keycloak_user_id = $1", [ROOT_ID]);
  await ownerQuery("DELETE FROM admin_super_admin_singleton");
});
check("setup: Keycloak refuses every other account, role mapping, creation, listing and realm change", async () => {
  const t = await as("setup");
  await assert.rejects(idp.resetUserPassword(operator, password()), /403/);
  const refused = [
    await status(t, "PUT", `/users/${operator}`, { enabled: false }),
    await status(t, "DELETE", `/users/${operator}`),
    await status(t, "POST", `/users/${operator}/logout`),
    await status(t, "POST", `/users/${operator}/role-mappings/realm`, [superRole]),
    await status(t, "POST", "/users", { username: "op-stray" }),
    await status(t, "GET", "/roles/super_admin/users"),
    await status(t, "PUT", "", { bruteForceProtected: false }),
  ];
  assert.deepEqual(refused, Array(7).fill(403));
  assert.equal((await root("GET", `/users/${operator}`)).body.enabled, true);
});
/** Gives the setup client these scopes on one synthetic account, as provisioning does for the singleton. */
async function permit(name, userId, scopes) {
  const client = (await root("GET", "/clients?clientId=admin-permissions")).body[0].id;
  const authz = `/clients/${client}/authz/resource-server`;
  const policy = (await root("GET", `${authz}/policy?name=singleton-setup-client`)).body.find((p) => p.name === "singleton-setup-client").id;
  await root("POST", `${authz}/permission/scope`, { name, resourceType: "Users", resources: [userId], scopes, policies: [policy] });
}
const person = (username) => ({ username, enabled: true, email: `${username}@example.invalid`, emailVerified: true, firstName: "T", lastName: "O" });
const OTP = { type: "otp", secretData: JSON.stringify({ value: "JBSWY3DPEHPK3PXP" }), credentialData: JSON.stringify({ subType: "totp", digits: 6, counter: 0, period: 30, algorithm: "HmacSHA1", secretEncoding: "BASE32" }) };
/** What the setup client's own token may do to one account; the account is gone afterwards if deletion is allowed. */
async function powers(t, userId, username) {
  const put = (extra) => status(t, "PUT", `/users/${userId}`, { ...person(username), ...extra });
  const result = {
    password: await status(t, "PUT", `/users/${userId}/reset-password`, { type: "password", value: password(), temporary: false }),
    totp: await put({ credentials: [OTP] }),
    signOut: await status(t, "POST", `/users/${userId}/logout`),
    disable: await put({ enabled: false }),
  };
  const otp = (await root("GET", `/users/${userId}/credentials`)).body.find((c) => c.type === "otp");
  if (otp) result.removeTotp = await status(t, "DELETE", `/users/${userId}/credentials/${otp.id}`);
  result.delete = await status(t, "DELETE", `/users/${userId}`);
  return result;
}
check("residual risk SS03: `manage` on one account includes disabling and deleting it, and the reader sees both", async () => {
  const { id } = await root("POST", "/users", person("op-manage"));
  await permit("lab-manage", id, ["view", "manage", "reset-password"]);
  const result = await powers(await as("setup"), id, "op-manage");
  console.log(`     manage: ${JSON.stringify(result)}`);
  assert.deepEqual([result.disable, result.delete], [204, 204]);
  const events = (await call(await as("reader"), "GET", "/admin-events?resourceTypes=USER&max=50")).body.filter((e) => String(e.resourcePath).startsWith(`users/${id}`));
  console.log(`     events: ${JSON.stringify(events.map((e) => [e.operationType, e.resourcePath.split("/").slice(2).join("/")]))}`);
  const setupClient = (await root("GET", `/clients?clientId=${IDS.setup}`)).body[0].id;
  const deleted = events.find((e) => e.operationType === "DELETE" && e.resourcePath === `users/${id}`);
  assert.equal(deleted.authDetails.clientId, setupClient, "the event names the client");
});
check("narrower scope: `reset-password` without `manage` cannot disable or delete, and cannot set TOTP or sign out", async () => {
  const { id } = await root("POST", "/users", person("op-narrow"));
  await root("PUT", `/users/${id}`, { ...person("op-narrow"), credentials: [OTP] });
  await permit("lab-narrow", id, ["view", "reset-password"]);
  const result = await powers(await as("setup"), id, "op-narrow");
  console.log(`     reset-password only: ${JSON.stringify(result)}`);
  await root("DELETE", `/users/${id}`);
  assert.deepEqual(result, { password: 204, totp: 403, signOut: 403, disable: 403, delete: 403, removeTotp: 403 });
});
check("closed between uses: a disabled setup client gets no token, and one issued before stops working", async () => {
  const issued = await as("setup");
  const client = (await root("GET", `/clients?clientId=${IDS.setup}`)).body[0];
  await root("PUT", `/clients/${client.id}`, { ...client, enabled: false });
  try {
    assert.equal(await as("setup"), undefined);
    const late = await status(issued, "PUT", `/users/${ROOT_ID}/reset-password`, { type: "password", value: password(), temporary: false });
    console.log(`     earlier token while disabled: ${late}`);
    assert.ok([401, 403].includes(late), String(late));
  } finally {
    await root("PUT", `/clients/${client.id}`, { ...client, enabled: true });
  }
  assert.ok(await as("setup"));
});
check("recovery from a deletion: the account returns with the same id, so the recorded singleton still matches", async () => {
  const { id } = await root("POST", "/users", person("op-restored"));
  await root("POST", `/users/${id}/role-mappings/realm`, [superRole]);
  await permit("lab-restored", id, ["view", "manage", "reset-password"]);
  await root("DELETE", `/users/${id}`);
  await root("POST", "/partialImport", { ifResourceExists: "FAIL", users: [{ id, ...person("op-restored"), realmRoles: ["super_admin"] }] });
  try {
    const restored = (await root("GET", "/users?username=op-restored&exact=true")).body[0];
    const holders = (await idp.listSuperAdminUsers()).map((u) => u.id);
    const scoped = await status(await as("setup"), "PUT", `/users/${restored.id}/reset-password`, { type: "password", value: password(), temporary: false });
    console.log(`     same id: ${restored.id === id}, role: ${holders.includes(restored.id)}, setup permission survives: ${scoped}`);
    assert.equal(restored.id, id);
    assert.ok(holders.includes(id));
  } finally {
    for (const u of (await root("GET", "/users?username=op-restored&exact=true")).body) await root("DELETE", `/users/${u.id}`);
  }
});
check("lockout: five failures refuse the right password for a while", async () => {
  const value = password();
  await root("PUT", `/users/${operator}/reset-password`, { type: "password", value, temporary: false });
  const attempt = (p) => idp.passwordGrant({ username: "op-isolation", password: p });
  assert.equal((await attempt(value)).ok, true);
  for (let i = 0; i < 5; i += 1) await attempt(`wrong-${i}`);
  assert.equal((await attempt(value)).ok, false);
  const state = (await root("GET", `/attack-detection/brute-force/users/${operator}`)).body;
  assert.equal(state.disabled, true);
});
check("a second Super Admin is seen, recorded as an admin event, and stops provisioning unchanged", async () => {
  await root("POST", `/users/${operator}/role-mappings/realm`, [superRole]);
  assert.equal((await idp.listSuperAdminUsers()).length, 2);
  const events = await call(await as("reader"), "GET", "/admin-events?resourceTypes=REALM_ROLE_MAPPING&max=20");
  assert.equal(events.status, 200);
  assert.ok(events.body.some((e) => e.operationType === "CREATE" && String(e.resourcePath).includes(operator)));
  assert.ok(events.body.every((e) => e.representation === undefined), "events carry no request bodies");
  assert.throws(() => provision(), (e) => /exactly one super_admin holder/.test(e.stderr));
  await root("DELETE", `/users/${operator}/role-mappings/realm`, [superRole]);
  const old = fs.readFileSync(FILES.setup, "utf8");
  provision("--rotate-secrets");
  await assert.rejects(idp.resetUserPassword(ROOT_ID, password()), /sign-in failed/, "the replaced secret no longer works");
  await fetchSecrets();
  assert.notEqual(fs.readFileSync(FILES.setup, "utf8"), old);
  await idp.resetUserPassword(ROOT_ID, password());
  await assert.rejects(idp.resetUserPassword(operator, password()), /403/, "the limits survive a second provisioning run");
});
// Last: the operator contract test that follows starts from a realm with one Super Admin.
check("clean-up of the synthetic operator", () => root("DELETE", `/users/${operator}`));

(async () => {
  let failed = 0;
  for (const [name, fn] of checks) {
    try {
      await fn();
      console.log(`ok   ${name}`);
    } catch (err) {
      failed += 1;
      console.log(`FAIL ${name}\n     ${String(err?.message ?? err).split("\n").slice(0, 12).join("\n     ").slice(0, 900)}`);
    }
  }
  console.log(`\n${checks.length - failed}/${checks.length} passed`);
  process.exit(failed ? 1 : 0);
})();
