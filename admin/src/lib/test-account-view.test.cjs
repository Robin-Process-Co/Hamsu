const assert = require("node:assert/strict");
const path = require("node:path");
require("ts-node").register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});
const view = require("./test-account-view.ts");

const at = "2027-01-01T08:00:00.000Z";
const entry = {
  id: "entry", userAccountId: "00000000-0000-4000-8000-000000000101", reason: "r", current: true, addedBy: "operator", addedAt: at, endsAt: "2027-01-08T08:00:00.000Z",
  testVerifiedBy: null, testVerifiedAt: null, testVerifyReason: null, endedBy: null, endedAt: null, endReason: null,
};
const verified = { ...entry, testVerifiedBy: "operator", testVerifiedAt: at, testVerifyReason: "v" };
const ended = { ...verified, current: false, endedBy: "operator", endedAt: at, endReason: "e" };
const list = (entries, more = {}) => ({ open: true, maxDays: 30, entries, ...more });
assert.equal(view.parseTestAccounts(list([entry, verified, ended])).entries.length, 3);
assert.equal(view.parseTestAccounts(list([], { open: false })).open, false);
// What this page cannot read for certain is not shown at all.
for (const broken of [null, {}, list(null), list([null]), list([], { open: "true" }), list([], { open: undefined }), list([], { maxDays: "30" }), list([{ ...entry, current: undefined }]),
  list([{ ...entry, endsAt: "later" }]), list([{ ...entry, testVerifiedAt: undefined }]), list([{ ...entry, testVerifiedAt: at }]), list([{ ...verified, testVerifiedAt: null }]), list([{ ...ended, endedBy: null }])]) {
  assert.equal(view.parseTestAccounts(broken), null, JSON.stringify(broken));
}
const states = [entry, verified, { ...verified, current: false }, ended].map(view.entryState);
assert.equal(new Set(states.map((state) => state.text)).size, 4);
assert.deepEqual([entry, verified, ended].map((item) => view.entryState(item).tone), ["wait", "plain", "plain"], "only an entry without a verification waits");
assert.equal(states.some((state) => state.tone === "good"), false, "a test verification never looks like a real one");
assert.deepEqual(view.dayChoices(30), [1, 7, 14, 30]);
assert.deepEqual(view.dayChoices(10), [1, 7]);
assert.deepEqual(Object.keys(view.addProblems("123", " ")), ["account", "reason"]);
assert.deepEqual(view.addProblems(` ${entry.userAccountId} `, "r"), {});
assert.match(view.testAccountError("TEST_ACCOUNT_REFUSED", 409), /ایمیل.*متن‌های آزمایشی.*شخصی واقعی/, "every reason is named");
assert.match(view.testAccountError("constructor", 409), /409/);
assert.match(view.testAccountError(null, 503), /چیزی عوض نشد/);
console.log("test-account-view.test.cjs: ok");
