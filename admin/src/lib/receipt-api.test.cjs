// The Admin backend routes for payment evidence: every refused caller, the record of every read, and what each answer proves.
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
let asked = [];
let ended = 0;
const stub = (file, exports) => {
  const resolved = require.resolve(file);
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
};
class OperatorTokenRefused extends Error {}
class OperatorTokenUnavailable extends Error {}
stub("./admin-audit.ts", { writeAdminAudit: async (entry) => { if (state.auditFails) throw new Error("db"); audits.push(entry); }, reportLostRecord: () => () => {} });
stub("./http.ts", { requireSession: async () => state.session, adminMutationOriginAllowed: () => state.sameOrigin, clientIp: () => "test" });
stub("./config-admin.ts", { bearerClaims: () => state.claims });
stub("./admin-permission-gate.ts", {
  requireExplicitPermission: async (_session, key) => {
    asked.push(key);
    if (state.lookup === "error") return { ok: false, status: 503, code: "PERMISSION_LOOKUP_FAILED", message: "x" };
    return state.keys.includes(key) ? { ok: true } : { ok: false, status: 403, code: "FORBIDDEN", message: "x" };
  },
});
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

const secretFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "receipt-client-")), "client");
fs.writeFileSync(secretFile, "synthetic-secret\n");
const CONFIGURED = {
  CONTRACT_FINANCE_READ_CLIENT_ID: "read-client", CONTRACT_FINANCE_READ_AUDIENCE: "read-audience", CONTRACT_FINANCE_READ_CLIENT_SECRET_FILE: secretFile,
  CONTRACT_COMMAND_CLIENT_ID: "command-client", CONTRACT_COMMAND_AUDIENCE: "command-audience", CONTRACT_COMMAND_CLIENT_SECRET_FILE: secretFile,
  CONTRACT_COMMAND_BASE_URL: "http://contract.invalid/", ADMIN_OIDC_ISSUER: "http://idp.invalid/realms/admin",
  MARKET_COMMAND_CLIENT_ID: "market-client", MARKET_COMMAND_AUDIENCE: "market-audience",
  COMPETITION_FINANCE_COMMAND_CLIENT_ID: "finance-client", COMPETITION_FINANCE_COMMAND_AUDIENCE: "finance-audience",
};
global.fetch = async (url, init) => {
  calls.push({ url: String(url), init });
  if (String(url).endsWith("/token")) {
    if (state.idp === "down") throw new Error("down");
    return { ok: true, json: async () => ({ access_token: "service-token" }) };
  }
  if (state.service instanceof Error) throw state.service;
  const [status, body] = state.service;
  const headers = new Map([["content-type", "image/png"], ["content-disposition", 'attachment; filename="receipt.png"']]);
  return {
    status, headers, json: async () => { if (body === undefined) throw new Error("no JSON"); return body; },
    arrayBuffer: async () => { if (state.cut) throw new Error("cut"); return Uint8Array.from([1, 2, 3]).buffer; },
  };
};

const route = (name) => require(`../pages/api/finance/${name}.ts`).default;
const ID = "00000000-0000-4000-8000-0000000009f1";
const REQUEST = "00000000-0000-4000-8000-0000000009f2";
const REVIEW_BODY = { to: "rejected", expectedStatus: "under_review", note: "synthetic note", reasonCode: "unreadable" };
const CONFIRM_BODY = { requestId: REQUEST, paidAt: "2026-12-20T09:15:00+03:30", evidenceReference: "DOC-1", justification: "synthetic" };
const queue = { handler: route("receipts/index"), query: { reviewStatus: "uploaded" }, key: "invoice:view", path: "/receipts?reviewStatus=uploaded" };
const invoice = { handler: route("invoices/[invoiceId]/receipts"), query: { invoiceId: ID }, key: "invoice:view", path: `/invoices/${ID}/receipts` };
const payment = { handler: route("invoices/[invoiceId]/payment-state"), query: { invoiceId: ID }, key: "invoice:view", path: `/invoices/${ID}/payment-state` };
const content = { handler: route("receipts/[receiptId]/content"), query: { receiptId: ID }, key: "invoice:view", path: `/receipts/${ID}/content` };
const review = { handler: route("receipts/[receiptId]/decision"), query: { receiptId: ID }, key: "payment:confirm", path: `/receipts/${ID}/review`, body: REVIEW_BODY };
const confirm = { handler: route("invoices/[invoiceId]/confirmation"), query: { invoiceId: ID }, key: "payment:confirm", path: `/invoices/${ID}/confirmation`, body: CONFIRM_BODY };
const READS = [queue, invoice, payment, content];
const COMMANDS = [review, confirm];

async function call(target, changes = {}, request = {}, environment = {}) {
  Object.assign(state, {
    session: { state: "active", keycloakUserId: "admin-1", sessionId: "s" }, sameOrigin: true, claims: null, keys: [target.key], lookup: "ok",
    operator: "ok", idp: "ok", service: [200, { ok: true }], auditFails: false, cut: false,
  }, changes);
  for (const [name, value] of Object.entries({ ...CONFIGURED, ...environment })) {
    if (value === null) delete process.env[name];
    else process.env[name] = value;
  }
  audits = []; calls = []; operatorRequests = []; asked = []; ended = 0;
  const answer = { status: 0, body: undefined, headers: {} };
  const res = {
    status(code) { answer.status = code; return res; }, json(value) { answer.body = value; return res; },
    send(value) { answer.body = value; return res; }, setHeader(name, value) { answer.headers[name] = value; return res; },
  };
  await target.handler({ method: target.body ? "POST" : "GET", headers: {}, query: target.query, body: target.body, ...request }, res);
  return answer;
}
const serviceCalls = () => calls.filter((c) => !c.url.endsWith("/token"));

(async () => {
  // Refused callers: nothing is asked of the identity provider or the service, and each refusal is audited.
  for (const target of [...READS, ...COMMANDS]) {
    const other = target.key === "invoice:view" ? "payment:confirm" : "invoice:view";
    for (const [changes, status, code, reason] of [
      [{ claims: { iss: "http://idp.invalid/realms/hamsu-main" } }, 403, "FORBIDDEN", "main_session"],
      [{ session: null }, 401, "UNAUTHORIZED", "unauthenticated"],
      [{ session: { state: "setup_totp", keycloakUserId: "admin-1" } }, 403, "SETUP_INCOMPLETE", "setup_incomplete"],
      // The key of the other side opens nothing here.
      [{ keys: [other, "finance:view"] }, 403, "FORBIDDEN", `missing_${target.key}`],
      [{ lookup: "error" }, 503, "PERMISSION_LOOKUP_FAILED", null],
      ...(target.body ? [[{ sameOrigin: false }, 403, "FORBIDDEN", "origin_rejected"]] : []),
    ]) {
      const answer = await call(target, changes);
      assert.deepEqual([answer.status, answer.body.code], [status, code], target.path);
      assert.equal(calls.length + operatorRequests.length, 0, `${target.path} ${code}`);
      assert.deepEqual(audits.map((a) => [a.status, a.detail.reason]), reason ? [["denied", reason]] : []);
    }
    assert.equal((await call(target, { keys: [], auditFails: true })).status, 403, "a lost record opens nothing");
    for (const method of ["PUT", "DELETE", target.body ? "GET" : "POST"]) assert.equal((await call(target, {}, { method })).status, 405);
    assert.equal(calls.length, 0);
    await call(target);
    assert.deepEqual(asked, [target.key]);
  }

  // Not set up, or set up with another client or audience: refused before anything is sent.
  for (const [target, prefix, twin] of [[queue, "CONTRACT_FINANCE_READ", "command"], [content, "CONTRACT_FINANCE_READ", "command"], [review, "CONTRACT_COMMAND", "read"], [confirm, "CONTRACT_COMMAND", "read"]]) {
    for (const environment of [
      { [`${prefix}_CLIENT_ID`]: null }, { [`${prefix}_AUDIENCE`]: null }, { [`${prefix}_CLIENT_SECRET_FILE`]: null }, { [`${prefix}_CLIENT_SECRET_FILE`]: `${secretFile}-missing` },
      { CONTRACT_COMMAND_BASE_URL: null },
      ...["market", "finance", twin].flatMap((name) => [{ [`${prefix}_CLIENT_ID`]: `${name}-client` }, { [`${prefix}_AUDIENCE`]: `${name}-audience` }]),
    ]) {
      const answer = await call(target, {}, {}, environment);
      assert.deepEqual([answer.status, answer.body.code], [503, "FINANCIAL_COMMAND_DISABLED"], JSON.stringify(environment));
      assert.equal(calls.length + operatorRequests.length, 0);
      assert.deepEqual(audits.map((a) => [a.status, a.detail.reason]), [["failure", "command_disabled"]]);
    }
  }

  // Bad input is not sent.
  for (const query of [{}, { reviewStatus: "accepted" }, { reviewStatus: ["uploaded", "rejected"] }, { reviewStatus: "uploaded", after: "x" }, { reviewStatus: "uploaded", after: [ID, ID] }]) assert.equal((await call(queue, {}, { query })).status, 400);
  for (const target of [invoice, payment, content, review, confirm]) assert.equal((await call(target, {}, { query: { invoiceId: "../x", receiptId: "../x" } })).status, 400);
  for (const target of COMMANDS) for (const body of ["text", null, []]) assert.equal((await call(target, {}, { body })).status, 400);
  assert.equal((await call(confirm, {}, { body: { ...CONFIRM_BODY, requestId: "1" } })).status, 400);
  assert.equal(calls.length, 0);

  // Reads: the read client, the key that was verified, and the answer as it is.
  for (const target of READS) {
    const answer = await call(target, { service: [200, { items: [] }] });
    assert.equal(answer.status, 200);
    const { url, init } = serviceCalls()[0];
    assert.equal(url, `http://contract.invalid/internal/finance/payments${target.path}`);
    assert.deepEqual([init.method, init.redirect, init.headers.Authorization, init.headers["x-admin-operator-token"], init.headers["x-admin-permission"]], ["GET", "manual", "Bearer service-token", "operator-token", "invoice:view"]);
    assert.deepEqual(operatorRequests, [{ audience: "read-audience", scope: "read-audience-aud", fresh: target === content }]);
    assert.equal(answer.headers["Cache-Control"], "no-store");
    assert.deepEqual(audits.map((a) => [a.status, a.targetResourceId]), [["success", target === queue ? "payment-receipts" : ID]]);
    // Without the record of the read nothing is shown.
    const unrecorded = await call(target, { auditFails: true });
    assert.deepEqual([unrecorded.status, unrecorded.body.code, Object.keys(unrecorded.headers)], [503, "AUDIT_UNAVAILABLE", []]);
  }
  await call(queue, {}, { query: { reviewStatus: "rejected", after: ID, operatorId: "x" } });
  assert.equal(serviceCalls()[0].url, `http://contract.invalid/internal/finance/payments/receipts?reviewStatus=rejected&after=${ID}`);

  // The file: whole or not at all, and never something a browser renders on this origin.
  let answer = await call(content);
  assert.deepEqual([...answer.body], [1, 2, 3]);
  assert.deepEqual([answer.headers["Content-Type"], answer.headers["Content-Disposition"], answer.headers["X-Content-Type-Options"]], ["image/png", 'attachment; filename="receipt.png"', "nosniff"]);
  assert.match(answer.headers["Content-Security-Policy"], /sandbox/);
  assert.equal((await call(content, { cut: true })).body.code, "MARKET_COMMAND_UNAVAILABLE");
  for (const [status, code] of [[404, "NOT_FOUND"], [409, "RECEIPT_FILE_NOT_AVAILABLE"], [503, "RECEIPT_STORAGE_UNAVAILABLE"]]) {
    answer = await call(content, { service: [status, { code }] });
    assert.deepEqual([answer.status, answer.body.code, audits.map((a) => a.status)], [status, code, ["failure"]]);
  }

  // Commands: one request with the command client, a new operator token and only the documented fields.
  for (const target of COMMANDS) {
    answer = await call(target, {}, { body: { ...target.body, actorId: "someone", amount: "0" } });
    assert.equal(answer.status, 200);
    assert.equal(serviceCalls().length, 1);
    const { url, init } = serviceCalls()[0];
    assert.equal(url, `http://contract.invalid/internal/finance/payments${target.path}`);
    assert.deepEqual(JSON.parse(init.body), target.body);
    assert.deepEqual([init.method, init.headers["x-admin-permission"]], ["POST", "payment:confirm"]);
    assert.deepEqual(operatorRequests, [{ audience: "command-audience", scope: "command-audience-aud", fresh: true }]);
    assert.deepEqual(audits.map((a) => [a.status, a.targetResourceId]), [["success", ID]]);
    assert.doesNotMatch(JSON.stringify(audits), /synthetic|DOC-1/, "what was written is not copied into the record");
    assert.equal((await call(target, { auditFails: true })).status, 200, "a lost record does not change what was done");

    for (const [status, code, outcome] of [
      [409, "RECEIPT_REVIEW_CHANGED", "failure"], [403, "SYNTHETIC_ACCOUNT_REQUIRED", "failure"], [503, "SYNTHETIC_STANDING_UNAVAILABLE", "failure"], [503, "INVOICE_SOURCE_UNAVAILABLE", "failure"],
      [500, "INTERNAL_ERROR", "incomplete"], [409, "OPERATOR_TOKEN_REPLAYED", "incomplete"],
    ]) {
      answer = await call(target, { service: [status, { code }] });
      assert.deepEqual([answer.status, answer.body.code, audits.map((a) => a.status)], [status, code, [outcome]]);
    }
  }
  await call(review, {}, { body: { to: "paid", reasonCode: "a text that somebody wrote" } });
  assert.deepEqual([audits[0].detail.to, audits[0].detail.reasonCode], ["invalid", "invalid"]);

  // A command is called unknown unless it certainly was not carried out. A read never is.
  const refusedConnection = Object.assign(new Error("fetch failed"), { cause: { code: "ECONNREFUSED" } });
  for (const [changes, status, code, outcome] of [
    [{ service: new Error("socket closed") }, 504, "COMMAND_OUTCOME_UNKNOWN", "incomplete"],
    [{ service: [502, undefined] }, 504, "COMMAND_OUTCOME_UNKNOWN", "incomplete"],
    [{ service: [302, {}] }, 504, "COMMAND_OUTCOME_UNKNOWN", "incomplete"],
    [{ service: refusedConnection }, 503, "MARKET_COMMAND_UNAVAILABLE", "failure"],
    [{ idp: "down" }, 503, "MARKET_COMMAND_UNAVAILABLE", "failure"],
    [{ operator: "unavailable" }, 503, "MARKET_COMMAND_UNAVAILABLE", "failure"],
    [{ operator: "refused" }, 401, "OPERATOR_TOKEN_INVALID", "failure"],
  ]) {
    for (const target of [...COMMANDS, ...READS]) {
      answer = await call(target, changes);
      const expected = status === 504 && !target.body ? [503, "MARKET_COMMAND_UNAVAILABLE", ["failure"]] : [status, code, [outcome]];
      assert.deepEqual([answer.status, answer.body.code, audits.map((a) => a.status)], expected, `${target.path} ${code}`);
      assert.ok(serviceCalls().length <= 1, "never sent twice");
      assert.equal(ended, status === 401 ? 1 : 0);
    }
  }

  fs.rmSync(path.dirname(secretFile), { recursive: true });
  console.log("receipt-api.test.cjs: ok");
})().catch((err) => { console.error(err.stack); process.exit(1); });
