// The Admin backend routes for dead letters: every refused caller, what is sent, and what each answer proves.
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
const stub = (file, exports) => {
  const resolved = require.resolve(file);
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
};
class OperatorTokenRefused extends Error {}
class OperatorTokenUnavailable extends Error {}
stub("./admin-audit.ts", { writeAdminAudit: async (entry) => { audits.push(entry); }, reportLostRecord: () => () => {} });
stub("./http.ts", { requireSession: async () => state.session, adminMutationOriginAllowed: () => state.sameOrigin, clientIp: () => "test" });
stub("./admin-rbac.ts", { sessionIsSuperAdminSingleton: async () => { if (state.superAdmin === "error") throw new Error("db"); return state.superAdmin; } });
stub("./operator-refusal.ts", { endRefusedOperatorSession: async () => {}, OPERATOR_REFUSED_BODY: { code: "OPERATOR_TOKEN_INVALID" } });
stub("./operator-token.ts", {
  OperatorTokenRefused, OperatorTokenUnavailable,
  operatorToken: async (_session, request) => { operatorRequests.push(request); if (state.operator === "refused") throw new OperatorTokenRefused(); return "operator-token"; },
});

const secretFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "dead-letters-")), "client");
fs.writeFileSync(secretFile, "synthetic-secret\n");
Object.assign(process.env, {
  MARKET_COMMAND_CLIENT_ID: "market-client", MARKET_COMMAND_AUDIENCE: "market-audience", MARKET_COMMAND_CLIENT_SECRET_FILE: secretFile,
  OPPORTUNITY_COMMAND_BASE_URL: "http://opportunity.invalid/", COMPETITION_COMMAND_BASE_URL: "http://competition.invalid/", ADMIN_OIDC_ISSUER: "http://idp.invalid/realms/admin",
});
global.fetch = async (url, init) => {
  if (String(url).endsWith("/token")) return { ok: true, json: async () => ({ access_token: "service-token" }) };
  calls.push({ url: String(url), init });
  if (state.service instanceof Error) throw state.service;
  const [status, body] = state.service;
  return { status, json: async () => { if (body === undefined) throw new Error("no JSON"); return body; } };
};

const list = require("../pages/api/marketplace/dead-letters/index.ts").default;
const commands = require("../pages/api/marketplace/dead-letters/commands/index.ts").default;
const confirm = require("../pages/api/marketplace/dead-letters/commands/[commandId]/confirm.ts").default;
const ID = "00000000-0000-4000-8000-0000000009d1";
const BODY = { eventId: ID, sha256: "a".repeat(64), reason: "synthetic reason" };
const ROUTES = [
  ["list", list, "GET", "/dead-letters", "admin.marketplace.dead_letter.list"],
  ["commands", commands, "GET", "/dead-letters/commands", "admin.marketplace.dead_letter.commands"],
  ["request", commands, "POST", "/dead-letters/commands", "admin.marketplace.dead_letter.request"],
  ["confirm", confirm, "POST", `/dead-letters/commands/${ID}/confirm`, "admin.marketplace.dead_letter.confirm"],
];

async function call([, handler, method], changes = {}, request = {}) {
  Object.assign(state, { session: { state: "active", keycloakUserId: "admin-1", sessionId: "s" }, sameOrigin: true, superAdmin: true, operator: "ok", service: [200, { ok: true }] }, changes);
  audits = []; calls = []; operatorRequests = [];
  const answer = { status: 0, body: undefined };
  const res = { status(code) { answer.status = code; return res; }, json(value) { answer.body = value; return res; } };
  await handler({ method, headers: {}, query: { service: "opportunity", ...(handler === confirm ? { commandId: ID } : {}) }, body: method === "POST" ? BODY : undefined, ...request }, res);
  return answer;
}

(async () => {
  for (const route of ROUTES) {
    const [name, , method, target, action] = route;
    for (const [changes, status, code] of [
      [{ session: null }, 401, "UNAUTHORIZED"], [{ session: { state: "setup_totp", keycloakUserId: "admin-1" } }, 403, "SETUP_INCOMPLETE"],
      [{ superAdmin: false }, 403, "SUPER_ADMIN_ONLY"], [{ superAdmin: "error" }, 503, "PERMISSION_LOOKUP_FAILED"],
      ...(method === "POST" ? [[{ sameOrigin: false }, 403, "FORBIDDEN"]] : []),
    ]) {
      const answer = await call(route, changes);
      assert.deepEqual([answer.status, answer.body.code, calls.length, operatorRequests.length], [status, code, 0, 0], name);
      if (status !== 503) assert.deepEqual(audits.map((a) => [a.action, a.status]), [[`${action}.denied`, "denied"]]);
    }
    // Only a service that has this part is asked.
    for (const service of [undefined, "contract", "constructor", ["opportunity"], "../x"]) {
      assert.equal((await call(route, {}, { query: { service, commandId: ID } })).status, 400, `${name} ${service}`);
      assert.equal(calls.length, 0);
    }
    const answer = await call(route);
    assert.deepEqual([answer.status, calls.length, calls[0].url, calls[0].init.method], [200, 1, `http://opportunity.invalid/internal/marketplace${target}`, method]);
    assert.equal(calls[0].init.headers["x-admin-permission"], "super_admin");
    assert.equal(operatorRequests[0].fresh, method === "POST", "a command takes a new operator token");
    assert.deepEqual(audits.map((a) => [a.action, a.status, a.detail.service]), [[action, "success", "opportunity"]]);
    assert.equal(JSON.stringify(audits).includes(BODY.reason), false);
    const other = await call(route, {}, { query: { service: "competition", commandId: ID } });
    assert.deepEqual([other.status, calls.length, calls[0].url, audits.map((a) => a.detail.service)], [200, 1, `http://competition.invalid/internal/marketplace${target}`, ["competition"]]);
  }
  const [, , request, confirmation] = ROUTES;
  assert.equal((await call(ROUTES[0], {}, { method: "POST" })).status, 405);
  assert.equal((await call(confirmation, {}, { method: "GET" })).status, 405);
  await call(request, {}, { body: { ...BODY, force: true, all: true } });
  assert.deepEqual(JSON.parse(calls[0].init.body), BODY, "only the documented fields");
  for (const body of ["text", null, [], { ...BODY, eventId: "x" }]) assert.equal((await call(request, {}, { body })).status, 400);
  assert.equal((await call(confirmation, {}, { query: { service: "opportunity", commandId: "../x" } })).status, 400);

  // What an answer to a command proves.
  const refusedConnection = Object.assign(new Error("fetch failed"), { cause: { code: "ECONNREFUSED" } });
  for (const [service, status, code, outcome] of [
    [[409, { code: "DEAD_LETTER_FINANCIAL" }], 409, "DEAD_LETTER_FINANCIAL", "failure"], [[409, { code: "DEAD_LETTER_NOT_APPLIED" }], 409, "DEAD_LETTER_NOT_APPLIED", "failure"],
    [[503, { code: "DEAD_LETTERS_UNAVAILABLE" }], 503, "DEAD_LETTERS_UNAVAILABLE", "failure"], [refusedConnection, 503, "MARKET_COMMAND_UNAVAILABLE", "failure"],
    [[503, { code: "DEAD_LETTER_OUTCOME_UNKNOWN" }], 503, "DEAD_LETTER_OUTCOME_UNKNOWN", "incomplete"], [new Error("socket closed"), 504, "COMMAND_OUTCOME_UNKNOWN", "incomplete"],
    [[502, undefined], 504, "COMMAND_OUTCOME_UNKNOWN", "incomplete"],
  ]) {
    const answer = await call(confirmation, { service });
    assert.deepEqual([answer.status, answer.body.code, audits.map((a) => a.status), calls.length], [status, code, [outcome], 1]);
  }
  assert.equal((await call(confirmation, { operator: "refused" })).status, 401);
  assert.equal((await call(ROUTES[0], { service: new Error("socket closed") })).status, 503, "a read is never unknown");
  fs.rmSync(path.dirname(secretFile), { recursive: true });
  console.log("dead-letters-api.test.cjs: ok");
})().catch((err) => { console.error(err.stack); process.exit(1); });
