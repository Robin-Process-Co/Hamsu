// The write-only Magfa credentials route: every refusal, an unconfirmed write, and no value anywhere.
const assert = require("assert");
const path = require("path");

require("ts-node").register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});

const state = {};
const audits = [];
const logs = [];
const stub = (file, exports) => {
  const resolved = require.resolve(file);
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
};
stub("./admin-audit.ts", { writeAdminAudit: async (entry) => { audits.push(entry); }, reportLostRecord: () => () => {} });
stub("./http.ts", {
  requireSession: async () => state.session,
  adminMutationOriginAllowed: () => state.sameOrigin,
  clientIp: () => "test",
});
stub("./admin-permission-gate.ts", {
  requireExplicitPermission: async () => (state.hasKey ? { ok: true } : { ok: false, status: 403, code: "FORBIDDEN", message: "x" }),
});
stub("./admin-rbac.ts", { sessionIsSuperAdminSingleton: async () => state.superAdmin });
stub("./operator-refusal.ts", { refuseUnconfirmedOperator: async () => false });

process.env.VAULT_ADDR = "http://vault.invalid";
process.env.VAULT_ADMIN_ROLE_ID = "role";
process.env.VAULT_ADMIN_SECRET_ID = "secret";
let writes = [];
global.fetch = async (url, init) => {
  if (String(url).endsWith("/login")) return { ok: true, json: async () => ({ auth: { client_token: "t" } }) };
  writes.push([String(url), init.body]);
  if (state.vault === "lost") throw new Error("socket closed");
  return { ok: state.vault === "ok", status: state.vault === "ok" ? 200 : 403 };
};
console.info = (line) => logs.push(line);

const handler = require("../pages/api/communications/magfa-credentials.ts").default;
const BODY = { domain: "domain-value", username: "user-value", password: "password-value" };

async function call(changes = {}, body = BODY, method = "POST") {
  Object.assign(state, { session: { state: "active", keycloakUserId: "a" }, sameOrigin: true, hasKey: true, superAdmin: true, vault: "ok" }, changes);
  writes = [];
  const answer = { status: 0, body: undefined };
  const res = { status(code) { answer.status = code; return res; }, json(value) { answer.body = value; return res; } };
  await handler({ method, body }, res);
  return answer;
}

(async () => {
  const seen = [];
  const expect = async (status, ...args) => {
    const answer = await call(...args);
    assert.strictEqual(answer.status, status, JSON.stringify([args, answer]));
    seen.push(answer);
    return answer;
  };
  for (const [status, changes] of [
    [401, { session: null }], [403, { session: { state: "setup_password" } }], [403, { sameOrigin: false }],
    [403, { hasKey: false }], [403, { superAdmin: false }],
  ]) {
    await expect(status, changes);
    assert.strictEqual(writes.length, 0, "a refused request writes nothing");
  }
  await expect(405, {}, BODY, "GET");
  await expect(400, {}, { ...BODY, password: "has space" });
  assert.strictEqual(writes.length, 0);
  await expect(200);
  assert.strictEqual(writes.length, 1);
  assert.ok(writes[0][0].endsWith("/v1/secret/data/dev/main/magfa"));
  assert.strictEqual((await expect(503, { vault: "refused" })).body.code, "SAVE_FAILED");
  assert.strictEqual((await expect(504, { vault: "lost" })).body.code, "SAVE_UNCONFIRMED");
  assert.deepStrictEqual(audits.map((a) => a.status), ["success", "failure", "incomplete"]);
  const everything = JSON.stringify([seen, audits, logs]);
  for (const value of Object.values(BODY)) assert.ok(!everything.includes(value), "a credential value appeared");
  process.stdout.write("magfa-credentials tests passed\n");
})().catch((err) => {
  process.stderr.write(`${err.stack}\n`);
  process.exit(1);
});
