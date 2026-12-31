const assert = require("node:assert/strict");
const path = require("node:path");
require("ts-node").register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});
const view = require("./privacy-request-view.ts");

const row = { id: "synthetic", reference: "PR-SYNTHETIC1", type: "deletion", status: "received", createdAt: "2026-12-31T08:00:00.000Z" };
const event = { status: "in_review", operatorId: "operator", answer: null, authorityCheck: null, at: "2026-12-31T09:00:00.000Z" };
const detail = { ...row, description: "", userAccountId: "person", events: [event] };
assert.equal(view.parsePrivacyList({ total: 1, requests: [row] }).requests[0].type, "deletion");
assert.deepEqual(view.parsePrivacyList({ total: 0, requests: [] }).requests, []);
assert.equal(view.parsePrivacyDetail(detail).events.length, 1);
// A type or state that this page does not know is never shown as another one.
for (const broken of [null, {}, { total: 1 }, { total: "1", requests: [] }, { total: 1, requests: [null] }, { total: 1, requests: [{ ...row, type: "later" }] },
  { total: 1, requests: [{ ...row, status: "constructor" }] }, { total: 1, requests: [{ ...row, reference: "" }] }]) {
  assert.equal(view.parsePrivacyList(broken), null, JSON.stringify(broken));
}
for (const broken of [null, row, { ...detail, userAccountId: "" }, { ...detail, events: [null] }, { ...detail, events: [{ ...event, status: "deleted" }] }, { ...detail, events: [{ ...event, answer: undefined }] }]) {
  assert.equal(view.parsePrivacyDetail(broken), null, JSON.stringify(broken));
}
assert.deepEqual(Object.keys(view.privacyProblems("", " ", "")), ["result", "answer"]);
assert.deepEqual(Object.keys(view.privacyProblems("answer", "text", " ")), ["check"]);
assert.deepEqual(view.privacyProblems("decline", "text", ""), {});
assert.match(view.privacyError("PRIVACY_REQUEST_CHANGED", 409), /چیزی ثبت نشد/);
assert.match(view.privacyError("constructor", 409), /409/);
assert.match(view.privacyError(null, 503), /چیزی عوض نشد/);
console.log("privacy-request-view.test.cjs: ok");
