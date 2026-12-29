// Run by service-identity.integration.sh. The compiled realm settings of identity-service against a real
// Keycloak, on a realm that has no limits yet; the realm file has to name the same values.
// Synthetic account in a disposable server.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "../..");
const { ensureRealmSettings, forgetFailedSignIns, SIGN_IN_LIMITS } = require(path.join(root, "services/identity-service/dist/keycloak-login-flow.js"));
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
  const api = Object.fromEntries(["get", "post", "put", "delete"].map((m) => [m, (where, body) => call(m.toUpperCase(), `/${realm}${where}`, body)]));
  const answer = async (password, username = "synthetic") => {
    const res = await form(`${base}/realms/${realm}/protocol/openid-connect/token`, { grant_type: "password", client_id: "check", username, password });
    return { status: res.status, body: res.status === 200 ? null : await res.json() };
  };
  const signIn = async (...who) => {
    const { status, body } = await answer(...who);
    return status === 200 ? "signed in" : `${status} ${JSON.stringify(body)}`;
  };
  /** The sign-in page after one attempt without its scripts and the values of this one visit, or "signed in". */
  const page = async (password, username = "synthetic") => {
    const query = new URLSearchParams({ client_id: "check", response_type: "code", scope: "openid", redirect_uri: "http://127.0.0.1:9/done" });
    const first = await fetch(`${base}/realms/${realm}/protocol/openid-connect/auth?${query}`);
    assert.equal(first.status, 200, "sign-in page");
    const action = /<form[^>]*action="([^"]+)"/.exec(await first.text())[1].replaceAll("&amp;", "&");
    const cookie = first.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const res = await fetch(action, { method: "POST", redirect: "manual", headers: { cookie }, body: new URLSearchParams({ username, password }) });
    if (res.status === 302) return "signed in";
    assert.equal(res.status, 200, "the form again");
    return (await res.text()).replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
      .replaceAll(`value="${username}"`, 'value=""').replace(/(session_code|execution|tab_id|client_data)=[^"&]*/g, "$1").replace(/\s+/g, " ").trim();
  };
  let refused;
  const pause = (ms) => new Promise((done) => setTimeout(done, ms));
  // A pause between them: two failures within a second would already count as an attack of their own.
  const fail = async (times, username) => {
    for (let i = 0; i < times; i += 1) {
      assert.equal(await signIn("wrong", username), refused);
      await pause(1200);
    }
  };
  const user = (username) => ({
    username, enabled: true, email: `${username}@example.test`, emailVerified: true, firstName: "Synthetic", lastName: "Account",
    credentials: [{ type: "password", value: PASSWORD }],
  });
  const created = await call("POST", "", {
    realm, enabled: true, accessTokenLifespan: 777, bruteForceProtected: false,
    clients: [{ clientId: "check", publicClient: true, directAccessGrantsEnabled: true, redirectUris: ["http://127.0.0.1:9/done"] }],
    users: ["synthetic", "waiting", "recovering", "suspended"].map(user),
  });
  assert.equal(created.status, 201, "realm");
  // The control: without the limits, wrong passwords change nothing.
  refused = await signIn("wrong");
  assert.match(refused, /^4\d\d .*"invalid_grant"/, "a wrong password");
  for (let i = 0; i < 5; i += 1) assert.equal(await signIn("wrong"), refused);
  assert.equal(await signIn(PASSWORD), "signed in", "the right password works before");

  const before = (await api.get("")).body;
  await ensureRealmSettings(api);
  await ensureRealmSettings(api);
  const stored = (await api.get("")).body;
  assert.equal(stored.accessTokenLifespan, 777);
  assert.deepEqual(stored, { ...before, loginTheme: "hamsu", ...SIGN_IN_LIMITS }, "every other setting stays");
  assert.equal(await signIn(PASSWORD), "signed in", "the right password still works");
  assert.equal(await page(PASSWORD), "signed in");
  assert.equal(await signIn("wrong"), refused);
  await pause(1200);
  const wrongPage = await page("wrong");
  assert.match(wrongPage, /The email or password is incorrect\./, "the page names the refusal");
  await pause(1200);
  assert.equal(await signIn(PASSWORD), "signed in", "a right password in between starts the count again");
  await fail(SIGN_IN_LIMITS.failureFactor);
  assert.equal(await signIn(PASSWORD), refused, "after five failures the right password is answered like a wrong one");
  assert.equal(await page(PASSWORD), wrongPage, "and the page says the same");
  const account = (await api.get("/users?username=synthetic&exact=true")).body[0];
  assert.equal(account.enabled, true, "the account itself is not disabled");

  // The wait ends by itself. A short one, so that the test need not take a minute.
  assert.ok((await api.put("", { waitIncrementSeconds: 6 })).ok);
  await fail(SIGN_IN_LIMITS.failureFactor, "waiting");
  assert.equal(await signIn(PASSWORD, "waiting"), refused);
  await pause(8000);
  assert.equal(await signIn(PASSWORD, "waiting"), "signed in", "after the wait the right password works");
  assert.ok((await api.put("", { waitIncrementSeconds: SIGN_IN_LIMITS.waitIncrementSeconds })).ok);

  // A new password during the wait, set the way identity-service does it.
  await fail(SIGN_IN_LIMITS.failureFactor, "recovering");
  const { id } = (await api.get("/users?username=recovering&exact=true")).body[0];
  assert.ok((await api.put(`/users/${id}/reset-password`, { type: "password", value: "synthetic-New-2", temporary: false })).ok);
  console.log(`observed: a new password alone answers "${await signIn("synthetic-New-2", "recovering")}" during the wait`);
  assert.equal(await forgetFailedSignIns(api, id), true);
  assert.equal(await signIn("synthetic-New-2", "recovering"), "signed in", "a new password works at once");

  // A disabled account: only the person who knows its password may learn that.
  const suspended = (await api.get("/users?username=suspended&exact=true")).body[0];
  assert.ok((await api.put(`/users/${suspended.id}`, { ...suspended, enabled: false })).ok);
  assert.equal(await page("wrong", "suspended"), wrongPage, "a disabled account and a wrong password");
  await pause(1200);
  const known = await page(PASSWORD, "suspended");
  assert.notEqual(known, "signed in");
  console.log(`observed: a disabled account with the right password reads "${known.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim()}"`);

  for (const lang of ["en", "fa"]) {
    const text = readFileSync(path.join(root, `infra/keycloak/themes/hamsu/login/messages/messages_${lang}.properties`), "utf8");
    const says = (key) => new RegExp(`^${key}=(.+?)\\r?$`, "m").exec(text)?.[1];
    assert.ok(says("invalidUserMessage"));
    for (const key of ["accountTemporarilyDisabledMessage", "accountPermanentlyDisabledMessage"]) assert.equal(says(key), says("invalidUserMessage"), `${lang} ${key}`);
  }
  const file = require(path.join(root, "infra/keycloak/hamsu-main-realm.json"));
  for (const [name, value] of Object.entries(SIGN_IN_LIMITS)) assert.equal(file[name], value, `realm file: ${name}`);
  console.log("PASS main realm: sign-in limits");
}
main().catch((err) => { console.error("FAIL main realm:", err.message); process.exit(1); });
