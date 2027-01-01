const assert = require("node:assert/strict");
const path = require("node:path");
require("ts-node").register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});
const view = require("./identity-test-view.ts");

const at = "2027-01-01T08:00:00.000Z";
const entry = {
  id: "entry", userAccountId: "00000000-0000-4000-8000-000000000101", reason: "r", costApproval: "c", current: true, openedBy: "operator", openedAt: at,
  endsAt: "2027-01-01T10:00:00.000Z", endedBy: null, endedAt: null, endReason: null, asked: [{ step: "mobile_match", at }],
};
const ended = { ...entry, current: false, endedBy: "operator", endedAt: at, endReason: "e" };
const steps = ["mobile_match", "identity_video", "identity_inquiry"];
const list = (entries, more = {}) => ({ open: true, maxHours: 24, steps, entries, ...more });
assert.equal(view.parseIdentityTests(list([entry, ended])).entries.length, 2);
assert.equal(view.parseIdentityTests(list([], { open: false })).open, false);
// What this page cannot read for certain is not shown at all, above all what was asked.
for (const broken of [null, {}, list(null), list([null]), list([], { open: "true" }), list([], { maxHours: "24" }), list([], { steps: undefined }), list([], { steps: [1] }),
  list([{ ...entry, asked: undefined }]), list([{ ...entry, asked: [null] }]), list([{ ...entry, asked: [{ step: "mobile_match", at: "later" }] }]),
  list([{ ...entry, costApproval: undefined }]), list([{ ...entry, current: undefined }]), list([{ ...entry, endedAt: undefined }]), list([{ ...ended, endedBy: null }]), list([{ ...entry, endReason: "e" }])]) {
  assert.equal(view.parseIdentityTests(broken), null, JSON.stringify(broken));
}
assert.equal(view.readIdentityTests(null), null);
assert.ok(Math.abs(Date.parse(view.readIdentityTests(list([entry])).readAt) - Date.now()) < 60_000, "the time of the reading");
assert.deepEqual([view.untilNextRead(entry.endsAt, Date.parse(entry.endsAt) - 5000), view.untilNextRead(entry.endsAt, Date.parse(entry.endsAt) + 5000)], [6000, 30_000]);
assert.deepEqual([entry, { ...entry, current: false }, ended].map((item) => view.testState(item).tone), ["wait", "plain", "plain"]);
assert.equal(new Set([entry, { ...entry, current: false }, ended].map((item) => view.testState(item).text)).size, 3);
assert.deepEqual(steps.map((step) => view.askedAt(entry, step)), [at, null, null]);
assert.equal(new Set([...steps, "other"].map(view.stepName)).size, 4);
assert.deepEqual([view.hourChoices(24), view.hourChoices(3)], [[1, 2, 4, 8, 12, 24], [1, 2]]);
assert.deepEqual(Object.keys(view.openProblems("123", " ", "")).sort(), ["account", "cost", "reason"]);
assert.deepEqual(view.openProblems(` ${entry.userAccountId} `, "c", "r"), {});
for (const code of ["IDENTITY_TESTS_CLOSED", "IDENTITY_TEST_RUNNING", "IDENTITY_TEST_LIMIT", "IDENTITY_TEST_ASKED", "IDENTITY_TEST_REFUSED", "IDENTITY_TEST_NO_SMS", "IDENTITY_TEST_ENDED", "IDENTITY_TEST_NOT_FOUND", "ACCOUNT_NOT_ACTIVE", "ACCOUNT_NOT_FOUND", "VALIDATION", "SUPER_ADMIN_ONLY"]) {
  assert.doesNotMatch(view.identityTestError(code, 409), /409/, code);
}
assert.match(view.identityTestError("IDENTITY_TEST_NO_SMS", 409), /از ایمیل‌های آزمایشی است، یا .*خالی یا نادرست/, "both causes are named");
assert.match(view.identityTestError("IDENTITY_TEST_REFUSED", 409), /شخص ایرانی نیست، یا .*بوده، یا .*ثبت‌نام/, "every cause is named");
assert.match(view.identityTestError("IDENTITY_TEST_ASKED", 409), /پرسشی .*یا هر دو کد/, "both causes are named");
assert.match(view.identityTestError("constructor", 409), /409/);
assert.match(view.identityTestError(null, 503), /چیزی عوض نشد/);
console.log("identity-test-view.test.cjs: ok");
