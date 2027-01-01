// Approve and reject (D-362 item 1): closed for everyone, except for the Super Admin on Stage with the setting on.
const assert = require("node:assert/strict");
const path = require("node:path");
require("ts-node").register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});

const state = {};
let audits = [];
let sent = [];
const stub = (file, exports) => {
  const resolved = require.resolve(file);
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
};
class Refused extends Error {}
class Unavailable extends Error {}
stub("./admin-audit.ts", { writeAdminAudit: async (entry) => { audits.push(entry); } });
stub("./http.ts", { requireSession: async () => state.session, adminMutationOriginAllowed: () => state.sameOrigin, clientIp: () => "test" });
stub("./admin-rbac.ts", {
  sessionIsSuperAdminSingleton: async () => { if (state.superAdmin === "error") throw new Error("db"); return state.superAdmin; },
  resolveAdminPermissions: async () => state.permissions,
});
// A stored grant of either key must not open anything, so the grant check here says yes to everybody.
stub("./admin-permission-gate.ts", { requireExplicitPermission: async () => ({ ok: true }) });
stub("./operator-refusal.ts", { endRefusedOperatorSession: async () => {}, OPERATOR_REFUSED_BODY: { code: "OPERATOR_TOKEN_INVALID" } });
stub("./operator-token.ts", { OperatorTokenRefused: Refused, OperatorTokenUnavailable: Unavailable });
stub("./market-command-client.ts", {
  MarketCommandUnavailable: Unavailable, fetchMarketContent: async () => { throw new Error("not used"); },
  dispatchMarketCommand: async (command) => { sent.push(command); return { status: 200, body: { state: "Published", approvals: 1, requiredApprovals: 1 } }; },
});

const { stageReviewOpen } = require("./stage-review.ts");
const { marketPermissionKey, MARKET_COMMANDS, stageReviewKey } = require("./market-admin-policy.ts");
const approve = require("../pages/api/marketplace/opportunities/[id]/approve.ts").default;
const reject = require("../pages/api/marketplace/opportunities/[id]/reject.ts").default;
const cancel = require("../pages/api/marketplace/opportunities/[id]/cancel.ts").default;
const capabilities = require("../pages/api/marketplace/capabilities.ts").default;
const ID = "00000000-0000-4000-8000-000000000501";
const OPEN = { HAMSU_APP_ENV: "stage", STAGE_OPPORTUNITY_REVIEW_ENABLED: "true" };

async function call(handler, environment, changes = {}, request = {}) {
  Object.assign(state, { session: { state: "active", keycloakUserId: "admin-1" }, sameOrigin: true, superAdmin: true, permissions: [] }, changes);
  for (const name of Object.keys(OPEN)) {
    if (environment[name] === undefined) delete process.env[name];
    else process.env[name] = environment[name];
  }
  audits = []; sent = [];
  const answer = {};
  const res = { status(code) { answer.status = code; return res; }, json(body) { answer.body = body; return res; } };
  await handler({ method: handler === capabilities ? "GET" : "POST", headers: {}, query: { id: ID }, body: { reason: "synthetic reason", operatorId: "someone" }, ...request }, res);
  return answer;
}

const CLOSED = [
  {}, { HAMSU_APP_ENV: "stage" }, { STAGE_OPPORTUNITY_REVIEW_ENABLED: "true" }, { ...OPEN, STAGE_OPPORTUNITY_REVIEW_ENABLED: "false" },
  { ...OPEN, STAGE_OPPORTUNITY_REVIEW_ENABLED: "TRUE" }, { ...OPEN, STAGE_OPPORTUNITY_REVIEW_ENABLED: " true" },
  { ...OPEN, HAMSU_APP_ENV: "production" }, { ...OPEN, HAMSU_APP_ENV: "development" }, { ...OPEN, HAMSU_APP_ENV: "Stage" },
];
const COMMANDS = [[approve, "approve"], [reject, "reject"]];

(async () => {
  assert.equal(stageReviewOpen(OPEN), true);
  for (const environment of CLOSED) assert.equal(stageReviewOpen(environment), false, JSON.stringify(environment));
  // Only these two commands have such a key, and neither is an ordinary approved one.
  assert.deepEqual(MARKET_COMMANDS.filter((command) => stageReviewKey(command)), ["opportunity.approve", "opportunity.reject"]);
  for (const name of ["approve", "reject"]) {
    assert.equal(stageReviewKey(`opportunity.${name}`), `opportunity:${name}`);
    assert.equal(marketPermissionKey(`opportunity.${name}`), null);
  }
  assert.equal(stageReviewKey("constructor"), null);

  for (const [handler, name] of COMMANDS) {
    for (const environment of CLOSED) {
      const answer = await call(handler, environment);
      assert.deepEqual([answer.status, answer.body.code, sent.length], [403, "PERMISSION_KEY_NOT_APPROVED", 0], `${name} ${JSON.stringify(environment)}`);
    }
    for (const [changes, status, code] of [
      [{ session: null }, 401, "UNAUTHORIZED"], [{ session: { state: "setup_totp", keycloakUserId: "admin-1" } }, 403, "SETUP_INCOMPLETE"],
      [{ sameOrigin: false }, 403, "FORBIDDEN"],
      [{ superAdmin: false, permissions: [`opportunity:${name}`] }, 403, "SUPER_ADMIN_ONLY"], [{ superAdmin: "error" }, 503, "PERMISSION_LOOKUP_FAILED"],
    ]) {
      const answer = await call(handler, OPEN, changes);
      assert.deepEqual([answer.status, answer.body.code, sent.length], [status, code, 0], `${name} ${code}`);
    }
    await call(handler, OPEN, { superAdmin: false });
    assert.deepEqual(audits.map((a) => [a.action, a.status, a.detail.reason]), [[`admin.marketplace.opportunity.${name}.denied`, "denied", "not_super_admin_singleton"]]);

    assert.equal((await call(handler, OPEN)).status, 200);
    assert.deepEqual([sent.length, sent[0].permission, sent[0].path, sent[0].sensitive], [1, `opportunity:${name}`, `/opportunities/${ID}/${name}`, true]);
    assert.deepEqual(sent[0].body, name === "reject" ? { reason: "synthetic reason" } : undefined, "nothing else of the browser is forwarded");
    assert.deepEqual(audits.map((a) => [a.action, a.status]), [[`admin.marketplace.opportunity.${name}`, "success"]]);
  }
  assert.deepEqual([(await call(reject, OPEN, {}, { body: {} })).body.code, sent.length], ["REASON_REQUIRED", 0]);

  // The page is told the same; the other commands do not depend on the setting.
  const may = async (environment, changes) => (await call(capabilities, environment, changes)).body.commands;
  for (const [environment, changes, open] of [[OPEN, {}, true], [OPEN, { superAdmin: false, permissions: ["opportunity:approve"] }, false], [CLOSED[3], {}, false], [CLOSED[6], {}, false]]) {
    const commands = await may(environment, changes);
    for (const name of ["approve", "reject"]) assert.equal(commands[`opportunity.${name}`].granted, open, JSON.stringify([environment, changes]));
    assert.equal(commands["offer.invalidate"].keyApproved, false);
  }
  assert.equal((await call(capabilities, OPEN, { superAdmin: "error" })).status, 503);
  for (const environment of [OPEN, {}]) assert.equal((await call(cancel, environment, { superAdmin: false })).status, 200, "cancel keeps its own rule");
  console.log("stage-review.test.cjs: ok");
})().catch((error) => { console.error(error); process.exit(1); });
