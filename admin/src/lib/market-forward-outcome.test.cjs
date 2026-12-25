/** What the panel answers for a marketplace write when something fails before, during or after it is sent. */
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
require("ts-node").register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});

class Unavailable extends Error { code = "MARKET_COMMAND_UNAVAILABLE"; }
class Refused extends Error {}
class TokenUnavailable extends Error { code = "OPERATOR_TOKEN_UNAVAILABLE"; }
let dispatch;
let auditFails = false;
let audits = [];
let ended = 0;
const stubs = {
  "./admin-audit": { writeAdminAudit: async (entry) => { if (auditFails) throw new Error("audit store is down"); audits.push(entry); } },
  "./admin-auth-service": {},
  "./admin-permission-gate": {},
  "./http": { clientIp: () => null },
  "./market-command-client": { MarketCommandUnavailable: Unavailable, dispatchMarketCommand: () => dispatch(), fetchMarketContent: async () => { throw new Error("not used"); } },
  "./operator-refusal": { endRefusedOperatorSession: async () => { ended += 1; }, OPERATOR_REFUSED_BODY: { code: "OPERATOR_TOKEN_INVALID" } },
  "./operator-token": { OperatorTokenRefused: Refused, OperatorTokenUnavailable: TokenUnavailable },
  "./token-guard": {},
};
const load = Module._load;
Module._load = function (request, parent, isMain) {
  if (parent?.filename?.endsWith("market-admin.ts") && request in stubs) return stubs[request];
  return load.call(this, request, parent, isMain);
};
const { forwardMarketCommand } = require("./market-admin.ts");
Module._load = load;
const { CommandOutcomeUnknown } = require("./command-delivery.ts");
const { commandOutcome } = require("./command-outcome.ts");

async function forward(method, run, auditDown = false) {
  dispatch = run;
  auditFails = auditDown;
  audits = [];
  const answers = [];
  const res = { status: (status) => ({ json: (body) => void answers.push({ status, body }) }) };
  const access = { session: { keycloakUserId: "operator", sessionId: "s" }, permission: "catalog:manage" };
  await forwardMarketCommand({ headers: {} }, res, access, "catalog.manage", { method, path: "/catalog" });
  assert.equal(answers.length, 1, "one answer");
  return { ...answers[0], outcome: commandOutcome(answers[0].status, answers[0].body.code ?? null) };
}
const fails = (err) => async () => { throw err; };

(async () => {
  const error = console.error;
  console.error = () => undefined;
  // The service carried it out; the audit store failing afterwards does not change that answer.
  for (const auditDown of [false, true]) {
    const done = await forward("POST", async () => ({ status: 200, body: { ok: true } }), auditDown);
    assert.deepEqual([done.status, done.body, done.outcome], [200, { ok: true }, "ok"]);
    const conflict = await forward("POST", async () => ({ status: 409, body: { code: "VERSION_CONFLICT" } }), auditDown);
    assert.deepEqual([conflict.status, conflict.body.code, conflict.outcome], [409, "VERSION_CONFLICT", "refused"]);
    // An error that does not prove "not sent" is unknown, whatever it is.
    for (const err of [new CommandOutcomeUnknown("no answer"), new Error("unexpected"), new TypeError("unexpected")]) {
      const unknown = await forward("POST", fails(err), auditDown);
      assert.deepEqual([unknown.status, unknown.body.code, unknown.outcome], [504, "COMMAND_OUTCOME_UNKNOWN", "unknown"]);
      assert.doesNotMatch(unknown.body.message, /Nothing was/);
      if (!auditDown) assert.deepEqual([audits.length, audits[0].status, audits[0].detail.reason], [1, "incomplete", "outcome_unknown"]);
    }
    // Errors raised before the command is sent stay refusals.
    for (const err of [new Unavailable("no connection"), new TokenUnavailable("no token")]) {
      const unsent = await forward("POST", fails(err), auditDown);
      assert.deepEqual([unsent.status, unsent.body.code, unsent.outcome], [503, "MARKET_COMMAND_UNAVAILABLE", "refused"]);
      if (!auditDown) assert.equal(audits[0].status, "failure");
    }
    ended = 0;
    const refused = await forward("POST", fails(new Refused("operator")), auditDown);
    assert.deepEqual([refused.status, refused.outcome, ended], [401, "unauthenticated", 1]);
  }
  // A read changes nothing, so its failure is never an unknown outcome.
  const read = await forward("GET", fails(new Error("unexpected")));
  assert.deepEqual([read.status, read.body.code, audits.length], [503, "MARKET_COMMAND_UNAVAILABLE", 0]);
  console.error = error;
  console.log("market-forward-outcome.test.cjs: ok");
})().catch((err) => {
  console.log(err);
  process.exit(1);
});
