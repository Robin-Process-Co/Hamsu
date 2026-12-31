const assert = require("node:assert/strict");
const path = require("node:path");
require("ts-node").register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});
const mode = require("./approval-mode-view.ts");

const change = { approvers: 2, reason: "synthetic", changedBy: "operator", changedAt: "2026-12-31T08:00:00.000Z" };
const entry = { process: "company_approval", approvers: 1, isDefault: true, history: [] };
assert.deepEqual(mode.parseApprovalModes({ modes: [entry, { ...entry, process: "later", history: [change] }] }).map((m) => m.process), ["company_approval", "later"]);
assert.deepEqual(mode.parseApprovalModes({ modes: [] }), []);
// What cannot be read for certain is not shown as a number of approvers.
for (const broken of [null, {}, { modes: {} }, { modes: [null] }, { modes: [{ ...entry, approvers: 3 }] }, { modes: [{ ...entry, approvers: "1" }] }, { modes: [{ ...entry, isDefault: undefined }] },
  { modes: [{ ...entry, history: null }] }, { modes: [{ ...entry, history: [{ ...change, approvers: 0 }] }] }]) {
  assert.equal(mode.parseApprovalModes(broken), null, JSON.stringify(broken));
}
assert.equal(mode.otherChoice(1), 2);
assert.equal(mode.otherChoice(2), 1);
assert.ok(mode.reasonProblem("  "));
assert.equal(mode.reasonProblem(" دلیل "), null);
assert.ok(mode.reasonProblem("x".repeat(mode.REASON_LIMIT + 1)));
// "One" is the Super Admin alone; nobody else is told that one approval is enough.
assert.match(mode.APPROVERS_EFFECTS[1], /مدیر ارشد به‌تنهایی.*نفر دوم همچنان لازم/);
for (const code of ["SUPER_ADMIN_ONLY", "APPROVAL_MODE_UNCHANGED", "VALIDATION"]) assert.notEqual(mode.approvalModeError(code, 409), mode.approvalModeError(null, 409), code);
assert.match(mode.approvalModeError(null, 503), /چیزی عوض نشد/);
console.log("approval-mode-view.test.cjs: ok");
