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
for (const [, value] of service.matchAll(/"(held_\w+|closed_without_invoice|payable_pending_invoice|invoiced)"/g)) assert.ok(cause.DISPOSITION_LABELS[value], value);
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
const item = (disposition, causeInForce = null) => ({ causeInForce, obligations: [{ liableSide: "organizer", disposition: "held_organizer_rule_open" }, { liableSide: "winning_participant", disposition }] });
assert.deepEqual(cause.causeBody(form({ reason: " abc ", evidenceReference: "  " }), item("held_undetermined")), { cause: "participant", reason: "abc", evidenceReference: null, expectedCauseId: null });
assert.equal(cause.causeBody(form(), item("payable_pending_invoice", { causeId: "c-1" })).expectedCauseId, "c-1");
assert.equal(cause.canRecordCause(item("held_undetermined")), true);
assert.equal(cause.canRecordCause(item("payable_pending_invoice")), true);
for (const settled of ["closed_without_invoice", "invoiced"]) assert.equal(cause.canRecordCause(item(settled)), false);
assert.equal(cause.canRecordCause({ causeInForce: null, obligations: [] }), false);

console.log("release-cause.test.cjs: ok");
