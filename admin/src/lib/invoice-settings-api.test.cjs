// The Admin backend routes of the invoice settings: every refused caller, which client each call uses, and what each answer proves.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
require("ts-node").register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});

const state = {};
let audits = [];
let calls = [];
let operatorRequests = [];
let ended = 0;
const stub = (file, exports) => {
  const resolved = require.resolve(file);
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
};
class OperatorTokenRefused extends Error {}
class OperatorTokenUnavailable extends Error {}
stub("./admin-audit.ts", { writeAdminAudit: async (entry) => { audits.push(entry); if (state.auditFails) throw new Error("db"); }, reportLostRecord: () => () => {} });
stub("./http.ts", { requireSession: async () => state.session, adminMutationOriginAllowed: () => state.sameOrigin, clientIp: () => "test" });
stub("./admin-rbac.ts", { sessionIsSuperAdminSingleton: async () => { if (state.superAdmin === "error") throw new Error("db"); return state.superAdmin; } });
stub("./operator-refusal.ts", { endRefusedOperatorSession: async () => { ended += 1; }, OPERATOR_REFUSED_BODY: { code: "OPERATOR_TOKEN_INVALID" } });
stub("./operator-token.ts", {
  OperatorTokenRefused, OperatorTokenUnavailable,
  operatorToken: async (_session, request) => {
    operatorRequests.push(request);
    if (state.operator === "refused") throw new OperatorTokenRefused();
    if (state.operator === "unavailable") throw new OperatorTokenUnavailable();
    return "operator-token";
  },
});

const secretFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "invoice-settings-")), "client");
fs.writeFileSync(secretFile, "synthetic-secret\n");
const CONFIGURED = {
  COMPETITION_FINANCE_COMMAND_CLIENT_ID: "finance-client", COMPETITION_FINANCE_COMMAND_AUDIENCE: "finance-audience", COMPETITION_FINANCE_COMMAND_CLIENT_SECRET_FILE: secretFile, COMPETITION_COMMAND_BASE_URL: "http://competition.invalid/",
  CONTRACT_FINANCE_READ_CLIENT_ID: "read-client", CONTRACT_FINANCE_READ_AUDIENCE: "read-audience", CONTRACT_FINANCE_READ_CLIENT_SECRET_FILE: secretFile,
  CONTRACT_COMMAND_CLIENT_ID: "command-client", CONTRACT_COMMAND_AUDIENCE: "command-audience", CONTRACT_COMMAND_CLIENT_SECRET_FILE: secretFile, CONTRACT_COMMAND_BASE_URL: "http://contract.invalid/",
  ADMIN_OIDC_ISSUER: "http://idp.invalid/realms/admin", MARKET_COMMAND_CLIENT_ID: "market-client", MARKET_COMMAND_AUDIENCE: "market-audience",
};
global.fetch = async (url, init) => {
  calls.push({ url: String(url), init });
  if (String(url).endsWith("/token")) {
    if (state.idp === "down") throw new Error("down");
    return { ok: true, json: async () => ({ access_token: "service-token" }) };
  }
  if (state.service instanceof Error) throw state.service;
  const [status, body] = state.service;
  return { status, json: async () => { if (body === undefined) throw new Error("no JSON"); return body; } };
};

const route = (name) => require(`../pages/api/finance/${name}.ts`).default;
const ISSUANCE = { handler: route("invoice-issuance"), url: "http://competition.invalid/internal/finance/invoice-issuance", audience: "finance-audience", prefix: "COMPETITION_FINANCE_COMMAND", target: "invoice-issuance" };
const ACCOUNT = { handler: route("fee-account-text"), url: "http://competition.invalid/internal/finance/fee-account-text", audience: "finance-audience", prefix: "COMPETITION_FINANCE_COMMAND", target: "fee-account-text" };
const REASONS = { handler: route("rejection-reason-texts/index"), url: "http://contract.invalid/internal/finance/payments/rejection-reason-texts", audience: "read-audience", prefix: "CONTRACT_FINANCE_READ", target: "rejection-reason-texts" };
const ACCOUNT_BODY = { text: "invented text", testContent: true, expectedVersionNo: null };
const READS = [ISSUANCE, ACCOUNT, REASONS];
const COMMANDS = [
  { ...ISSUANCE, body: { enabled: true } },
  { ...ACCOUNT, body: ACCOUNT_BODY },
  { handler: route("rejection-reason-texts/[code]"), query: { code: "duplicate" }, url: `${REASONS.url}/duplicate`, audience: "command-audience", prefix: "CONTRACT_COMMAND", target: "duplicate", body: { fa: "invented text", en: null, expectedVersionNo: 3 } },
];

async function call(target, changes = {}, request = {}, environment = {}) {
  Object.assign(state, {
    session: { state: "active", keycloakUserId: "admin-1", sessionId: "s" }, sameOrigin: true, superAdmin: true, operator: "ok", idp: "ok", service: [200, { ok: true }], auditFails: false,
  }, changes);
  for (const [name, value] of Object.entries({ ...CONFIGURED, ...environment })) {
    if (value === null) delete process.env[name];
    else process.env[name] = value;
  }
  audits = []; calls = []; operatorRequests = []; ended = 0;
  const answer = { status: 0, body: undefined };
  const res = { status(code) { answer.status = code; return res; }, json(value) { answer.body = value; return res; } };
  await target.handler({ method: target.body ? "POST" : "GET", headers: {}, query: target.query ?? {}, body: target.body, ...request }, res);
  return answer;
}
const serviceCalls = () => calls.filter((c) => !c.url.endsWith("/token"));

(async () => {
  for (const target of [...READS, ...COMMANDS]) {
    // Refused callers: nothing is asked of the identity provider or a service, and each refusal is audited.
    for (const [changes, status, code, reason] of [
      [{ session: null }, 401, "UNAUTHORIZED", "unauthenticated"],
      [{ session: { state: "setup_totp", keycloakUserId: "admin-1" } }, 403, "SETUP_INCOMPLETE", "setup_incomplete"],
      [{ superAdmin: false }, 403, "SUPER_ADMIN_ONLY", "not_super_admin_singleton"],
      [{ superAdmin: false, auditFails: true }, 403, "SUPER_ADMIN_ONLY", "not_super_admin_singleton"],
      [{ superAdmin: "error" }, 503, "PERMISSION_LOOKUP_FAILED", null],
      ...(target.body ? [[{ sameOrigin: false }, 403, "FORBIDDEN", "origin_rejected"]] : []),
    ]) {
      const answer = await call(target, changes);
      assert.deepEqual([answer.status, answer.body.code], [status, code], target.url);
      assert.equal(calls.length + operatorRequests.length, 0, code);
      assert.deepEqual(audits.map((a) => [a.status, a.detail.reason]), reason ? [["denied", reason]] : []);
    }
    for (const method of ["PUT", "DELETE"]) assert.equal((await call(target, {}, { method })).status, 405);

    // Not set up, or set up with another client or audience: refused before anything is sent.
    for (const environment of [
      { [`${target.prefix}_CLIENT_ID`]: null }, { [`${target.prefix}_AUDIENCE`]: null }, { [`${target.prefix}_CLIENT_SECRET_FILE`]: null },
      { [`${target.prefix}_CLIENT_ID`]: "market-client" }, { [`${target.prefix}_AUDIENCE`]: "market-audience" },
    ]) {
      const answer = await call(target, {}, {}, environment);
      assert.deepEqual([answer.status, answer.body.code], [503, "FINANCIAL_COMMAND_DISABLED"], JSON.stringify(environment));
      assert.equal(calls.length + operatorRequests.length, 0);
      assert.deepEqual(audits.map((a) => a.detail.reason), target.body ? ["command_disabled"] : []);
    }
  }

  // Reads: the service's body as it is, a reusable operator token, no permission stated by the panel.
  for (const target of READS) {
    const answer = await call(target, { service: [200, { items: [] }] });
    assert.deepEqual(answer, { status: 200, body: { items: [] } });
    const { url, init } = serviceCalls()[0];
    assert.deepEqual([url, init.method, init.redirect, init.headers["x-admin-operator-token"]], [target.url, "GET", "manual", "operator-token"]);
    assert.equal("x-admin-permission" in init.headers, false);
    assert.deepEqual(operatorRequests, [{ audience: target.audience, scope: `${target.audience}-aud`, fresh: false }]);
  }

  // Commands: one PUT with a new operator token and only the documented fields; what was written is not copied into the record.
  for (const target of COMMANDS) {
    let answer = await call(target, {}, { body: { ...target.body, actorId: "someone" } });
    assert.equal(answer.status, 200);
    assert.equal(serviceCalls().length, 1);
    const { url, init } = serviceCalls()[0];
    assert.deepEqual([url, init.method, init.headers["Content-Type"]], [target.url, "PUT", "application/json"]);
    assert.deepEqual(JSON.parse(init.body), target.body);
    assert.equal("x-admin-permission" in init.headers, false);
    assert.deepEqual(operatorRequests, [{ audience: target.audience, scope: `${target.audience}-aud`, fresh: true }]);
    assert.deepEqual(audits.map((a) => [a.status, a.targetResourceId]), [["success", target.target]]);
    assert.doesNotMatch(JSON.stringify(audits), /invented/);
    assert.equal((await call(target, { auditFails: true })).status, 200, "a lost record does not change what was done");

    for (const body of ["text", null, []]) assert.equal((await call(target, {}, { body })).status, 400);
    assert.equal(calls.length, 0);

    for (const [status, code, outcome] of [[409, "FEE_ACCOUNT_TEXT_CHANGED", "failure"], [503, "FINANCIAL_COMMAND_DISABLED", "failure"], [500, "INTERNAL_ERROR", "incomplete"], [409, "OPERATOR_TOKEN_REPLAYED", "incomplete"]]) {
      answer = await call(target, { service: [status, { code }] });
      assert.deepEqual([answer.status, answer.body.code, audits.map((a) => a.status)], [status, code, [outcome]]);
    }
  }

  // Bad input is not sent: no other value for the switch, no account text without the statement that it is invented, no other reason.
  for (const enabled of [undefined, null, "true", 1]) assert.equal((await call(COMMANDS[0], {}, { body: { enabled } })).status, 400);
  for (const testContent of [undefined, null, false, "true"]) assert.equal((await call(COMMANDS[1], {}, { body: { ...ACCOUNT_BODY, testContent } })).status, 400);
  for (const code of [undefined, "new", "../x", ["duplicate"]]) assert.equal((await call(COMMANDS[2], {}, { query: { code } })).status, 400);
  assert.equal(calls.length, 0);

  // A command is called unknown unless it certainly was not carried out. A read never is.
  const refusedConnection = Object.assign(new Error("fetch failed"), { cause: { code: "ECONNREFUSED" } });
  for (const [changes, status, code, outcome] of [
    [{ service: new Error("socket closed") }, 504, "COMMAND_OUTCOME_UNKNOWN", "incomplete"],
    [{ service: [502, undefined] }, 504, "COMMAND_OUTCOME_UNKNOWN", "incomplete"],
    [{ service: refusedConnection }, 503, "MARKET_COMMAND_UNAVAILABLE", "failure"],
    [{ idp: "down" }, 503, "MARKET_COMMAND_UNAVAILABLE", "failure"],
    [{ operator: "unavailable" }, 503, "MARKET_COMMAND_UNAVAILABLE", "failure"],
    [{ operator: "refused" }, 401, "OPERATOR_TOKEN_INVALID", "failure"],
  ]) {
    for (const target of [...COMMANDS, ...READS]) {
      const answer = await call(target, changes);
      const expected = status === 504 && !target.body ? [503, "MARKET_COMMAND_UNAVAILABLE"] : [status, code];
      assert.deepEqual([answer.status, answer.body.code], expected, `${target.url} ${code}`);
      assert.deepEqual(audits.map((a) => a.status), target.body ? [outcome] : []);
      assert.ok(serviceCalls().length <= 1, "never sent twice");
      assert.equal(ended, status === 401 ? 1 : 0);
    }
  }

  fs.rmSync(path.dirname(secretFile), { recursive: true });
  console.log("invoice-settings-api.test.cjs: ok");
})().catch((err) => { console.error(err.stack); process.exit(1); });
