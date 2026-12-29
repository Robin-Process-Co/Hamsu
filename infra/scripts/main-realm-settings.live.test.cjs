// Run by service-identity.integration.sh. The compiled realm settings of identity-service against a real
// Keycloak, on a realm that has no limits yet; the realm file has to name the same values.
// Synthetic account in a disposable server.
const assert = require("node:assert/strict");
const path = require("node:path");
const root = path.join(__dirname, "../..");
const { ensureRealmSettings, SIGN_IN_LIMITS } = require(path.join(root, "services/identity-service/dist/keycloak-login-flow.js"));
const base = process.env.SID_BASE;
const PASSWORD = "synthetic-Right-1";

const form = (url, fields) => fetch(url, { method: "POST", body: new URLSearchParams(fields) });
async function admin() {
  const res = await form(`${base}/realms/master/protocol/openid-connect/token`, {
    grant_type: "password", client_id: "admin-cli", username: "admin", password: process.env.SID_ADMIN_PASSWORD,
  });
  assert.equal(res.status, 200, "administrator token");
  const headers = { authorization: `Bearer ${(await res.json()).access_token}`, "content-type": "application/json" };
  return async (method, where, body) => {
    const answer = await fetch(`${base}/admin/realms${where}`, { method, headers, body: body && JSON.stringify(body) });
    return { ok: answer.ok, status: answer.status, body: await answer.json().catch(() => null) };
  };
}

async function main() {
  const call = await admin();
  const realm = "sign-in-limits";
  const api = Object.fromEntries(["get", "post", "put"].map((m) => [m, (where, body) => call(m.toUpperCase(), `/${realm}${where}`, body)]));
  /** "signed in", or the status and body of the refusal. */
  const signIn = async (password) => {
    const res = await form(`${base}/realms/${realm}/protocol/openid-connect/token`, {
      grant_type: "password", client_id: "check", username: "synthetic", password,
    });
    return res.status === 200 ? "signed in" : `${res.status} ${await res.text()}`;
  };
  const created = await call("POST", "", {
    realm, enabled: true, accessTokenLifespan: 777, bruteForceProtected: false,
    clients: [{ clientId: "check", publicClient: true, directAccessGrantsEnabled: true }],
    users: [{ username: "synthetic", enabled: true, email: "synthetic@example.test", emailVerified: true, firstName: "Synthetic", lastName: "Account", credentials: [{ type: "password", value: PASSWORD }] }],
  });
  assert.equal(created.status, 201, "realm");
  // The control: without the limits, wrong passwords change nothing.
  const refused = await signIn("wrong");
  assert.match(refused, /^4\d\d .*"invalid_grant"/, "a wrong password");
  for (let i = 0; i < 5; i += 1) assert.equal(await signIn("wrong"), refused);
  assert.equal(await signIn(PASSWORD), "signed in", "the right password works before");

  await ensureRealmSettings(api);
  await ensureRealmSettings(api);
  const stored = (await api.get("")).body;
  assert.equal(stored.accessTokenLifespan, 777, "other settings stay");
  assert.equal(stored.loginTheme, "hamsu");
  assert.equal(await signIn(PASSWORD), "signed in", "the right password still works");
  // A pause between them: two failures within a second would already count as an attack of their own.
  for (let i = 0; i < SIGN_IN_LIMITS.failureFactor; i += 1) {
    assert.equal(await signIn("wrong"), refused);
    await new Promise((done) => setTimeout(done, 1200));
  }
  assert.equal(await signIn(PASSWORD), refused, "after five failures the right password is answered like a wrong one");
  const account = (await api.get("/users?username=synthetic&exact=true")).body[0];
  assert.equal(account.enabled, true, "the account itself is not disabled");

  const file = require(path.join(root, "infra/keycloak/hamsu-main-realm.json"));
  for (const [name, value] of Object.entries(SIGN_IN_LIMITS)) assert.equal(file[name], value, `realm file: ${name}`);
  console.log("PASS main realm: sign-in limits");
}
main().catch((err) => { console.error("FAIL main realm:", err.message); process.exit(1); });
