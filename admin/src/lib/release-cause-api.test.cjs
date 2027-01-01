// The Admin backend routes for released allocations (D-281): every refused caller, and what each answer proves.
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

const secretFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "finance-command-")), "client");
fs.writeFileSync(secretFile, "synthetic-secret\n");
const CONFIGURED = {
  COMPETITION_FINANCE_COMMAND_CLIENT_ID: "finance-client", COMPETITION_FINANCE_COMMAND_AUDIENCE: "finance-audience",
  COMPETITION_FINANCE_COMMAND_CLIENT_SECRET_FILE: secretFile, COMPETITION_COMMAND_BASE_URL: "http://competition.invalid/",
  ADMIN_OIDC_ISSUER: "http://idp.invalid/realms/admin", MARKET_COMMAND_CLIENT_ID: "market-client", MARKET_COMMAND_AUDIENCE: "market-audience",
};
global.fetch = async (url, init) => {
  calls.push({ url: String(url), init });
  if (String(url).endsWith("/token")) {
    if (state.idp === "down") throw new Error("down");
    return { ok: state.idp !== "refused", json: async () => ({ access_token: "service-token" }) };
  }
  if (state.service instanceof Error) throw state.service;
  const [status, body] = state.service;
  return { status, json: async () => { if (body === undefined) throw new Error("no JSON"); return body; } };
};

const list = require("../pages/api/finance/released-allocations/index.ts").default;
const record = require("../pages/api/finance/released-allocations/[allocationId]/cause.ts").default;
const ID = "00000000-0000-4000-8000-0000000009f1";
const BODY = { cause: "platform", reason: "synthetic reason", evidenceReference: "DOC-1", expectedCauseId: null };

async function call(handler, changes = {}, request = {}, environment = {}) {
  Object.assign(state, {
    session: { state: "active", keycloakUserId: "admin-1", sessionId: "s" }, sameOrigin: true, superAdmin: true,
    operator: "ok", idp: "ok", service: [200, { ok: true }], auditFails: false,
  }, changes);
  for (const [name, value] of Object.entries({ ...CONFIGURED, ...environment })) {
    if (value === null) delete process.env[name];
    else process.env[name] = value;
  }
  audits = []; calls = []; operatorRequests = []; ended = 0;
  const answer = { status: 0, body: undefined };
  const res = { status(code) { answer.status = code; return res; }, json(value) { answer.body = value; return res; } };
  await handler({ method: handler === list ? "GET" : "POST", headers: {}, query: handler === list ? {} : { allocationId: ID }, body: handler === list ? undefined : BODY, ...request }, res);
  return answer;
}
const serviceCalls = () => calls.filter((c) => !c.url.endsWith("/token"));

(async () => {
  // Refused callers: nothing is asked of the identity provider or the service, and each refusal is audited.
  for (const handler of [list, record]) {
    for (const [changes, status, code, reason] of [
      [{ session: null }, 401, "UNAUTHORIZED", "unauthenticated"],
      [{ session: { state: "setup_totp", keycloakUserId: "admin-1" } }, 403, "SETUP_INCOMPLETE", "setup_incomplete"],
      [{ superAdmin: false }, 403, "SUPER_ADMIN_ONLY", "not_super_admin_singleton"],
      [{ superAdmin: false, auditFails: true }, 403, "SUPER_ADMIN_ONLY", "not_super_admin_singleton"],
      [{ superAdmin: "error" }, 503, "PERMISSION_LOOKUP_FAILED", null],
      ...(handler === record ? [[{ sameOrigin: false }, 403, "FORBIDDEN", "origin_rejected"]] : []),
    ]) {
      const answer = await call(handler, changes);
      assert.deepEqual([answer.status, answer.body.code], [status, code]);
      assert.equal(calls.length + operatorRequests.length, 0, code);
      assert.deepEqual(audits.map((a) => [a.status, a.detail.reason]), reason ? [["denied", reason]] : []);
    }
    for (const method of handler === list ? ["POST", "PUT", "DELETE"] : ["GET", "PUT", "DELETE"]) assert.equal((await call(handler, {}, { method })).status, 405);
    assert.equal(calls.length, 0);
  }

  // Not set up, or set up with the marketplace client: refused before anything is sent.
  for (const environment of [
    { COMPETITION_FINANCE_COMMAND_CLIENT_ID: null }, { COMPETITION_FINANCE_COMMAND_AUDIENCE: null }, { COMPETITION_FINANCE_COMMAND_CLIENT_SECRET_FILE: null },
    { COMPETITION_FINANCE_COMMAND_CLIENT_SECRET_FILE: `${secretFile}-missing` }, { COMPETITION_COMMAND_BASE_URL: null },
    { COMPETITION_FINANCE_COMMAND_CLIENT_ID: "market-client" }, { COMPETITION_FINANCE_COMMAND_AUDIENCE: "market-audience" },
  ]) {
    for (const handler of [list, record]) {
      const answer = await call(handler, {}, {}, environment);
      assert.deepEqual([answer.status, answer.body.code], [503, "FINANCIAL_COMMAND_DISABLED"], JSON.stringify(environment));
      assert.equal(calls.length + operatorRequests.length, 0);
    }
    assert.deepEqual(audits.map((a) => [a.status, a.detail.reason]), [["failure", "command_disabled"]]);
  }

  // Bad input is not sent.
  for (const query of [{ after: "x" }, { after: [ID, ID] }, { after: "" }]) assert.equal((await call(list, {}, { query })).status, 400);
  for (const request of [{ query: { allocationId: "../x" } }, { body: "text" }, { body: null }, { body: [] }]) assert.equal((await call(record, {}, request)).status, 400);
  assert.equal(calls.length, 0);

  // The read: known parameters only, a reusable operator token, the service's body as it is.
  let answer = await call(list, { service: [200, { items: [], nextAfter: null }] }, { query: { includeSettled: "true", after: ID, operatorId: "x" } });
  assert.deepEqual(answer, { status: 200, body: { items: [], nextAfter: null } });
  assert.equal(serviceCalls()[0].url, `http://competition.invalid/internal/finance/released-allocations?includeSettled=true&after=${ID}`);
  assert.deepEqual(operatorRequests, [{ audience: "finance-audience", scope: "finance-audience-aud", fresh: false }]);
  await call(list, {}, { query: { earlierRuleOnly: "true" } });
  assert.equal(serviceCalls()[0].url, "http://competition.invalid/internal/finance/released-allocations?earlierRuleOnly=true");
  await call(list, {}, { query: { includeSettled: "1", earlierRuleOnly: ["true", "true"] } });
  assert.equal(serviceCalls()[0].url, "http://competition.invalid/internal/finance/released-allocations");

  // The command: one request, a new operator token, only the documented fields, no authority stated by the panel.
  answer = await call(record, {}, { body: { ...BODY, operatorId: "someone", feeAmountIrr: "0" } });
  assert.equal(answer.status, 200);
  assert.equal(serviceCalls().length, 1);
  const { url, init } = serviceCalls()[0];
  assert.equal(url, `http://competition.invalid/internal/finance/released-allocations/${ID}/cause`);
  assert.deepEqual(JSON.parse(init.body), BODY);
  assert.deepEqual([init.method, init.redirect, init.headers.Authorization, init.headers["x-admin-operator-token"]], ["POST", "manual", "Bearer service-token", "operator-token"]);
  assert.deepEqual(Object.keys(init.headers).filter((name) => /^x-/.test(name)).sort(), ["x-admin-operator-token", "x-request-id"]);
  assert.equal(operatorRequests[0].fresh, true);
  assert.deepEqual([audits.length, audits[0].status, audits[0].targetResourceId, audits[0].detail.cause], [1, "success", ID, "platform"]);
  assert.equal((await call(record, { auditFails: true })).status, 200, "a lost audit row does not change what was done");

  // Refusals of the service keep their status and code.
  for (const [status, code] of [[409, "RELEASE_CAUSE_CHANGED"], [403, "SUPER_ADMIN_ONLY"], [503, "FINANCIAL_COMMAND_DISABLED"]]) {
    answer = await call(record, { service: [status, { code }] });
    assert.deepEqual([answer.status, answer.body.code, audits[0].status], [status, code, "failure"]);
  }

  // A server failure with a code of its own may have come after the cause was stored; so may a repeated token.
  for (const [status, code] of [[500, "INTERNAL_ERROR"], [503, "DATABASE_UNAVAILABLE"], [409, "OPERATOR_TOKEN_REPLAYED"]]) {
    answer = await call(record, { service: [status, { code }] });
    assert.deepEqual([answer.status, answer.body.code, audits.map((a) => a.status)], [status, code, ["incomplete"]]);
  }

  // A write is called unknown unless it certainly was not carried out. A read never is.
  const refusedConnection = Object.assign(new Error("fetch failed"), { cause: { code: "ECONNREFUSED" } });
  for (const [changes, status, code, outcome] of [
    [{ service: new Error("socket closed") }, 504, "COMMAND_OUTCOME_UNKNOWN", "incomplete"],
    [{ service: [502, undefined] }, 504, "COMMAND_OUTCOME_UNKNOWN", "incomplete"],
    [{ service: [302, {}] }, 504, "COMMAND_OUTCOME_UNKNOWN", "incomplete"],
    [{ service: refusedConnection }, 503, "MARKET_COMMAND_UNAVAILABLE", "failure"],
    [{ idp: "down" }, 503, "MARKET_COMMAND_UNAVAILABLE", "failure"],
    [{ idp: "refused" }, 503, "MARKET_COMMAND_UNAVAILABLE", "failure"],
    [{ operator: "unavailable" }, 503, "MARKET_COMMAND_UNAVAILABLE", "failure"],
    [{ operator: "refused" }, 401, "OPERATOR_TOKEN_INVALID", "failure"],
  ]) {
    answer = await call(record, changes);
    assert.deepEqual([answer.status, answer.body.code, audits.map((a) => a.status)], [status, code, [outcome]]);
    assert.ok(serviceCalls().length <= 1, "never sent twice");
    assert.equal(ended, status === 401 ? 1 : 0);
    if (status === 401) continue;
    answer = await call(list, changes);
    assert.deepEqual([answer.status, answer.body.code, audits.length], [503, "MARKET_COMMAND_UNAVAILABLE", 0]);
  }

  // No key stands for this authority.
  const source = ["release-cause-api.ts", "finance-super-admin.ts", "invoice-settings-api.ts", "finance-command-client.ts"].map((f) => fs.readFileSync(path.join(__dirname, f), "utf8")).join("\n");
  assert.equal(/requireExplicitPermission|sessionHasPermission|x-admin-permission|console\./.test(source), false);
  fs.rmSync(path.dirname(secretFile), { recursive: true });
  console.log("release-cause-api.test.cjs: ok");
})().catch((err) => { console.error(err.stack); process.exit(1); });
