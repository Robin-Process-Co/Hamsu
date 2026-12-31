const assert = require("node:assert/strict");
const path = require("node:path");
require("ts-node").register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});
const view = require("./category-correction-view.ts");

const row = { id: "synthetic", reference: "CC-SYNTHETIC1", status: "received", currentCategory: "iranian_individual", targetCategory: "non_iranian_individual", createdAt: "2026-12-31T08:00:00.000Z" };
const event = { status: "in_review", operatorId: "operator", answer: null, evidenceCheck: null, at: "2026-12-31T09:00:00.000Z" };
const detail = { ...row, userAccountId: "person", reason: "r", evidence: "e", details: { nationality: "DE" }, party: null, cases: [{ id: "c", caseKind: "iranian_individual_kyc", status: "closed" }],
  changes: [{ from: "iranian_individual", to: "non_iranian_individual", byRequest: false, at: event.at }], events: [event] };
assert.equal(view.parseCategoryList({ total: 1, requests: [row] }).requests.length, 1);
assert.equal(view.parseCategoryDetail(detail).details.nationality, "DE");
const iranian = { ...detail, targetCategory: "iranian_individual", currentCategory: "non_iranian_individual", details: { firstName: "a", lastName: "b", nationalIdMasked: "***0000", mobileMasked: "+989***67" } };
assert.ok(view.parseCategoryDetail(iranian));
assert.ok(view.parseCategoryDetail({ ...detail, party: { restrictions: ["IDENTITY_EXPIRED"], feeDebt: null } }));
// What this page does not know is never shown as something else.
for (const broken of [null, {}, { total: 1, requests: [null] }, { total: 1, requests: [{ ...row, status: "constructor" }] }, { total: 1, requests: [{ ...row, targetCategory: "legal_entity_operator" }] }]) {
  assert.equal(view.parseCategoryList(broken), null, JSON.stringify(broken));
}
for (const broken of [null, row, { ...detail, details: {} }, { ...iranian, details: { nationality: "DE" } }, { ...detail, party: undefined }, { ...detail, party: { restrictions: null, feeDebt: null } },
  { ...detail, cases: [null] }, { ...detail, changes: undefined }, { ...detail, events: [{ ...event, answer: undefined }] }]) {
  assert.equal(view.parseCategoryDetail(broken), null, JSON.stringify(broken));
}
assert.deepEqual(Object.keys(view.categoryProblems("", " ", "")), ["result", "answer"]);
assert.deepEqual(Object.keys(view.categoryProblems("approve", "text", " ")), ["check"]);
assert.deepEqual(view.categoryProblems("decline", "text", ""), {});
assert.match(view.categoryError("IRANIAN_PATH_REQUIRED", 409), /عوض نشد/);
assert.match(view.categoryError("constructor", 409), /409/);
assert.deepEqual(["CATEGORY_CHANGED", "CATEGORY_CORRECTION_NOT_POSSIBLE", "CATEGORY_REQUEST_CHANGED", "VALIDATION", null].map(view.accountMoved), [true, true, false, false, false]);
assert.match(view.restrictionWord("LATER"), /ناشناخته.*LATER/);
assert.equal(new Set([null, "FEE_DEBT_OVERDUE", "FEE_DEBT_UNKNOWN"].map(view.feeWord)).size, 3);
console.log("category-correction-view.test.cjs: ok");
