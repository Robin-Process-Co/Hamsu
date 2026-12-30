const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
require("ts-node").register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});
const cause = require("./release-cause.ts");
const { commandOutcome } = require("./command-outcome.ts");
const { marketErrorLabel, marketReadErrorLabel } = require("./market-admin-labels.ts");

// The values and codes are those of the owning service.
const service = fs.readFileSync(path.join(__dirname, "../../../services/competition-service/src/competition/release-cause.ts"), "utf8");
const causes = JSON.parse(/RELEASE_CAUSES = (\[[^\]]*\])/.exec(service)[1]);
assert.deepEqual([...cause.RELEASE_CAUSES], causes);
const closing = JSON.parse(/NO_FEE_CAUSES[^=]*= (\[[^\]]*\])/.exec(service)[1]);
assert.deepEqual(causes.filter(cause.isFinalCause), closing);
for (const value of causes) {
  assert.ok(cause.RELEASE_CAUSE_LABELS[value] && cause.RELEASE_CAUSE_EFFECTS[value], value);
  assert.equal(/قطعی است/.test(cause.RELEASE_CAUSE_EFFECTS[value]), closing.includes(value), value);
}
// Exactly the states the service produces: a new one needs a label here, and one that is gone may not stay.
const unionOf = (field) => [...new RegExp(`${field}: ((?:"\\w+"(?: \\| )?)+)`).exec(service)[1].matchAll(/"(\w+)"/g)].map((m) => m[1]).sort();
const states = unionOf("disposition");
assert.ok(states.length > 1);
assert.deepEqual(Object.keys(cause.DISPOSITION_LABELS).sort(), states);
assert.deepEqual(Object.keys(cause.EARLIER_RULE_NOTES).sort(), unionOf("underEarlierRule"));
// Decision D-337: no text of a choice says that a fee is, stays or may become payable.
for (const text of Object.values(cause.RELEASE_CAUSE_EFFECTS)) assert.doesNotMatch(text, /قابل پرداخت|می‌پردازد|مطالبه/);
for (const [, code] of service.matchAll(/(?:conflict|badRequest)\("([A-Z_]+)"/g)) {
  assert.notEqual(marketErrorLabel(code, 409), marketErrorLabel("NO_SUCH_CODE", 409), `${code} has a text of its own`);
}

// A refusal of a command that is configured on no host changed nothing; a read says why it is empty.
assert.equal(commandOutcome(503, "FINANCIAL_COMMAND_DISABLED"), "refused");
assert.match(marketErrorLabel("FINANCIAL_COMMAND_DISABLED", 503), /راه‌اندازی نشده/);
assert.match(marketReadErrorLabel("FINANCIAL_COMMAND_DISABLED", 503), /راه‌اندازی نشده/);

// The form repeats the limits of the service.
const form = (over) => ({ cause: "participant", reason: "abc", evidenceReference: "DOC-1", ...over });
assert.deepEqual(cause.causeProblems(form()), {});
assert.deepEqual(Object.keys(cause.causeProblems(form({ cause: "" }))), ["cause"]);
assert.deepEqual(Object.keys(cause.causeProblems(form({ reason: "  ab " }))), ["reason"]);
assert.deepEqual(Object.keys(cause.causeProblems(form({ reason: "x".repeat(2001) }))), ["reason"]);
assert.deepEqual(Object.keys(cause.causeProblems(form({ evidenceReference: " " }))), ["evidenceReference"]);
assert.deepEqual(Object.keys(cause.causeProblems(form({ evidenceReference: "x".repeat(501) }))), ["evidenceReference"]);
assert.deepEqual(cause.causeProblems(form({ cause: "undetermined", evidenceReference: "" })), {});

// The command names the cause that was on the screen, and null when none was.
const item = (disposition, causeInForce = null) => ({ causeInForce, obligations: [{ liableSide: "organizer", disposition: "no_fee_before_disclosure" }, { liableSide: "winning_participant", disposition }] });
assert.deepEqual(cause.causeBody(form({ reason: " abc ", evidenceReference: "  " }), item("no_fee_before_disclosure")), { cause: "participant", reason: "abc", evidenceReference: null, expectedCauseId: null });
assert.equal(cause.causeBody(form(), item("no_fee_before_disclosure", { causeId: "c-1" })).expectedCauseId, "c-1");
// The service refuses a cause only once the participant's obligation is invoiced or closed.
for (const state of states) assert.equal(cause.canRecordCause(item(state)), !["closed_without_invoice", "invoiced"].includes(state), state);
assert.equal(cause.canRecordCause({ causeInForce: null, obligations: [] }), false);

console.log("release-cause.test.cjs: ok");
