/** Admin command contract (D-161, D-163): both tokens, key delivery, single use. Runs against dist. */
const assert = require("node:assert/strict");
const { test, beforeEach } = require("node:test");
const { adminRealm, rsaKey } = require("./admin-tokens.cjs");
const {
  consumeOperatorToken, KEY_STALE_MS, parseSigningKeySet, requireAdminCommandCaller, resetAdminSigningKeys, signingKeyStatus,
} = require("../dist/index.js");

const API = { audience: "test-command", clientIds: "test-client" };
let realm;
beforeEach(() => {
  realm = adminRealm({ audience: API.audience, clientId: API.clientIds });
  Object.assign(process.env, realm.environment);
  resetAdminSigningKeys();
});
const seconds = () => Math.floor(Date.now() / 1000);
const attempt = (headers, api = API, now) => {
  try {
    return requireAdminCommandCaller(headers, api, now);
  } catch (err) {
    if (!err.code || typeof err.getStatus !== "function") throw err;
    return `${err.getStatus()} ${err.code}`;
  }
};
const withService = (token) => attempt({ ...realm.headers(), authorization: token === undefined ? undefined : `Bearer ${token}` });
const withOperator = (token) => attempt({ ...realm.headers(), "x-admin-operator-token": token });

test("a valid call returns the operator of the token", () => {
  const caller = attempt(realm.headers("any:key", { realm_access: { roles: ["super_admin", 5] } }));
  assert.deepEqual([caller.operatorId, caller.sessionId, caller.clientId, caller.realmRoles], ["operator-7", "session-7", "test-client", ["super_admin"]]);
  assert.deepEqual(attempt({ ...realm.headers(), "x-admin-operator-id": "operator-7" }).operatorId, "operator-7");
});

test("a stated operator never replaces the authenticated one", () => {
  for (const stated of ["operator-8", "", ["operator-7", "operator-8"]]) {
    assert.equal(attempt({ ...realm.headers(), "x-admin-operator-id": stated }), "403 OPERATOR_MISMATCH");
  }
  assert.equal(attempt({ authorization: `Bearer ${realm.service()}`, "x-admin-operator-id": "operator-7" }), "401 OPERATOR_TOKEN_INVALID");
});

test("service token: signature, issuer, audience, time, client and account type", () => {
  const T = "401 COMMAND_AUTH_REQUIRED";
  const C = "403 COMMAND_CLIENT_REJECTED";
  assert.equal(withService(undefined), T);
  assert.equal(withService("not.a.token"), T);
  assert.equal(withService(realm.service({}, rsaKey("k1"))), T);
  assert.equal(withService(realm.service({}, realm.key, { alg: "none" })), T);
  assert.equal(withService(realm.service({}, realm.key, { alg: "HS256" })), T);
  assert.equal(withService(realm.service({}, realm.key, { kid: undefined })), T);
  assert.equal(withService(realm.service({}, realm.key, { kid: "unknown" })), T);
  assert.equal(withService(realm.service({ iss: "https://main-idp.test/realms/hamsu-main" })), T);
  assert.equal(withService(realm.service({ aud: "other-command" })), T);
  assert.equal(withService(realm.service({ exp: seconds() - 31 })), T);
  assert.equal(withService(realm.service({ iat: seconds() + 60 })), T);
  assert.equal(withService(realm.service({ nbf: seconds() + 60 })), T);
  assert.equal(withService(realm.service({ azp: "other-client", client_id: "other-client" })), C);
  assert.equal(withService(realm.service({ client_id: "other-client" })), C);
  assert.equal(withService(realm.service({ preferred_username: "op_seven" })), C);
  // The operator's token is not a service token, and the other way round.
  assert.equal(withService(realm.operator()), C);
  assert.equal(withOperator(realm.service()), "401 OPERATOR_TOKEN_INVALID");
  // Thirty seconds of clock difference are tolerated.
  assert.equal(typeof withService(realm.service({ exp: seconds() - 20 })), "object");
});

test("operator token: exact audience, panel client, session, person, short life", () => {
  const bad = [
    undefined, "", realm.operator({}, rsaKey("k1")), realm.operator({ aud: ["test-command", "account"] }), realm.operator({ aud: "other-command" }),
    realm.operator({ aud: undefined }), realm.operator({ azp: "test-client" }), realm.operator({ sid: undefined }), realm.operator({ sub: undefined }),
    realm.operator({ jti: undefined }), realm.operator({ jti: "x".repeat(201) }), realm.operator({ preferred_username: "service-account-x" }),
    realm.operator({ iat: undefined }), realm.operator({ exp: seconds() + 900 }), realm.operator({ iss: "https://main-idp.test/realms/hamsu-main" }),
    realm.operator({ iat: seconds() - 100, exp: seconds() - 40 }),
  ];
  bad.forEach((token, index) => assert.equal(withOperator(token), "401 OPERATOR_TOKEN_INVALID", `case ${index}`));
  assert.equal(typeof withOperator(realm.operator({ aud: ["test-command"] })), "object");
  const [h, , s] = realm.operator().split(".");
  const altered = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(realm.operator().split(".")[1], "base64url")), sub: "operator-8" })).toString("base64url");
  assert.equal(withOperator(`${h}.${altered}.${s}`), "401 OPERATOR_TOKEN_INVALID");
});

test("missing configuration refuses every command", () => {
  const headers = realm.headers();
  assert.equal(attempt(headers, { ...API, audience: undefined }), "503 ADMIN_COMMAND_UNCONFIGURED");
  assert.equal(attempt(headers, { ...API, clientIds: " , " }), "503 ADMIN_COMMAND_UNCONFIGURED");
  for (const name of Object.keys(realm.environment)) {
    const value = process.env[name];
    delete process.env[name];
    assert.equal(attempt(headers), "503 ADMIN_COMMAND_UNCONFIGURED", name);
    process.env[name] = value;
  }
});

test("key delivery: rotation, unknown key, rollback, damage and recovery", () => {
  assert.equal(typeof attempt(realm.headers()), "object");
  const next = rsaKey("k2");
  const byNext = () => ({ ...realm.headers(), "x-admin-operator-token": realm.operator({}, next) });
  // Time moves on by 1.5 s per step: an unknown key id is looked up again at most once a second.
  let now = Date.now();
  const later = () => (now += 1500);
  assert.equal(attempt(byNext(), API, later()), "401 OPERATOR_TOKEN_INVALID");
  // The new key is delivered: the unknown key id causes one re-read and is then accepted.
  realm.deliver(realm.document([realm.key, next], 2));
  assert.equal(typeof attempt(byNext(), API, later()), "object");
  const unknown = () => attempt({ ...realm.headers(), "x-admin-operator-token": realm.operator({}, rsaKey("k3")) }, API, later());
  // A lower or equal serial cannot bring an old set back.
  realm.deliver(realm.document([realm.key], 2));
  assert.equal(unknown(), "401 OPERATOR_TOKEN_INVALID");
  assert.equal(typeof attempt(byNext(), API, later()), "object");
  // Damaged or private documents are ignored as a whole; the last good set stays in use.
  for (const damaged of ["", "{", JSON.stringify({ ...realm.document([realm.key], 9), keys: [{ ...realm.key.jwk, d: "x" }] })]) {
    realm.deliver(damaged);
    assert.equal(unknown(), "401 OPERATOR_TOKEN_INVALID");
    assert.equal(signingKeyStatus(now).serial, 2);
    assert.equal(typeof attempt(byNext(), API, now), "object");
  }
  // Recovery with a higher serial that no longer lists the first key: tokens of that key stop.
  realm.deliver(realm.document([next], 3));
  resetAdminSigningKeys();
  assert.equal(attempt(realm.headers()), "401 COMMAND_AUTH_REQUIRED");
});

test("a missing or stale key set refuses with 503 and recovers with a new publication", () => {
  realm.deliver(realm.document([realm.key], 1, Date.now() - KEY_STALE_MS - 1000));
  assert.equal(attempt(realm.headers()), "503 SIGNING_KEYS_STALE");
  realm.deliver(realm.document([realm.key], 2));
  resetAdminSigningKeys();
  assert.equal(typeof attempt(realm.headers()), "object");
  realm.deliver("");
  resetAdminSigningKeys();
  assert.equal(attempt(realm.headers()), "503 SIGNING_KEYS_STALE");
});

test("the key document holds public RS256 keys only", () => {
  const good = realm.document();
  assert.equal(parseSigningKeySet(JSON.stringify(good)).keys.length, 1);
  const [jwk] = good.keys;
  const bad = [
    { ...good, serial: 0 }, { ...good, serial: "1" }, { ...good, published_at: "x" }, { ...good, keys: [] }, { ...good, keys: [jwk, jwk] },
    { ...good, keys: [{ ...jwk, alg: "HS256" }] }, { ...good, keys: [{ ...jwk, use: "enc" }] }, { ...good, keys: [{ kty: "oct", kid: "x", k: "x" }] },
    ...["d", "p", "q", "dp", "dq", "qi", "k"].map((m) => ({ ...good, keys: [jwk, { ...jwk, kid: "k9", [m]: "x" }] })),
  ];
  for (const doc of bad) assert.throws(() => parseSigningKeySet(JSON.stringify(doc)));
});

test("single use: the second use of a token id is refused, a store failure refuses", async () => {
  const used = new Set();
  const store = async (sql, params) => {
    if (!sql.startsWith("INSERT")) return 0;
    if (used.has(params[0])) return 0;
    used.add(params[0]);
    return 1;
  };
  const caller = attempt(realm.headers());
  await consumeOperatorToken(caller, store);
  await assert.rejects(consumeOperatorToken(caller, store), (e) => e.code === "OPERATOR_TOKEN_REPLAYED" && e.getStatus() === 409);
  await consumeOperatorToken(attempt(realm.headers()), store);
  await assert.rejects(consumeOperatorToken(caller, async () => { throw new Error("database down"); }), /database down/);
});

test("the publisher writes public members only and never lowers the serial", async () => {
  const { nextSerial, publicSigningKeys } = await import("../../../infra/admin-signing-keys/publisher.mjs");
  const { jwk } = realm.key;
  const [published] = publicSigningKeys({ keys: [{ ...jwk, x5c: ["x"], x5t: "x" }, { ...jwk, kid: "enc", use: "enc", alg: "RSA-OAEP" }] });
  assert.deepEqual(published, jwk);
  for (const bad of [null, {}, { keys: [] }, { keys: [jwk, jwk] }, { keys: [jwk, { kty: "oct", k: "x" }] }, { keys: [{ ...jwk, d: "x" }] }, { keys: [{ ...jwk, n: "" }] }]) {
    assert.throws(() => publicSigningKeys(bad));
  }
  assert.equal(nextSerial(undefined, 5_000), 5);
  assert.equal(nextSerial(100, 5_000), 101);
});
