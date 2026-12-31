const assert = require("assert");
const path = require("path");
const { register } = require("ts-node");
register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});
const v = require("./confirmation-review-view.ts");
const { MARKET_REASON_LABELS, marketErrorLabel } = require("./market-admin-labels.ts");
const { commandOutcome } = require("./command-outcome.ts");

const AT = "2026-12-31T06:00:00.000Z";
const item = (over = {}) => ({
  allocationId: "a", opportunityId: "o", state: "in_review", openingReason: "both_not_confirmed", openedAt: AT, limitAt: AT, limitPassedAt: null, remainingSeconds: 7200,
  participantConfirmedAt: null, organizerConfirmedAt: null, confirmDeadline: null, extension: null, establishedAt: null, releasedAt: null, releaseReason: null, serverTime: AT, ...over,
});
const extension = { extendedAt: AT, hours: 5, endsAt: AT, operatorId: "x" };

// An answer this page does not know is no list and no case.
assert.equal(v.parseReviewList({ cases: [item(), item({ extension })] }).length, 2);
assert.deepEqual(v.parseReviewList({ cases: [] }), []);
for (const bad of [null, {}, { cases: null }, { cases: [item(), item({ state: "later" })] }, { cases: [item({ state: "toString" })] }, { cases: [item({ limitAt: null })] }, { cases: [item({ extension: {} })] }, { cases: [item({ participantConfirmedAt: undefined })] }]) {
  assert.equal(v.parseReviewList(bad), null, JSON.stringify(bad));
}
const step = (over = {}) => ({ step: "opened", actorId: "system", note: null, detail: { reason: "both_not_confirmed", limit_at: AT }, recordedAt: AT, ...over });
assert.equal(v.parseReviewDetail({ ...item(), steps: [step()] }).steps.length, 1);
assert.equal(v.parseReviewDetail(item()), null);
assert.equal(v.parseReviewDetail({ ...item(), steps: [step({ note: 5 })] }), null);

assert.deepEqual(["in_review", "extended", "establishment_pending", "established", "released"].map((state) => v.isOpenCase(item({ state }))), [true, true, true, false, false]);
assert.equal(v.remainingWords(null), "—");
assert.equal(v.remainingWords(0), "تمام شده");
assert.equal(v.remainingWords(59), "کمتر از یک دقیقه");
assert.equal(v.remainingWords(3600), "۱ ساعت");
assert.equal(v.remainingWords(3660 * 2), "۲ ساعت و ۲ دقیقه");

// One extension, only of a case in review and before its limit.
assert.equal(v.extensionBlocked(item()), null);
for (const over of [{ extension }, { state: "extended" }, { state: "establishment_pending" }, { state: "established" }, { state: "released" }, { limitPassedAt: AT }, { remainingSeconds: 0 }, { remainingSeconds: null }]) {
  assert.notEqual(v.extensionBlocked(item(over)), null, JSON.stringify(over));
}
// D-353: only a case in review is closed by hand. A used extension or a passed limit does not forbid it; an open window does.
for (const over of [{}, { extension }, { limitPassedAt: AT, remainingSeconds: 0 }]) assert.equal(v.closingBlocked(item(over)), null, JSON.stringify(over));
for (const state of ["extended", "establishment_pending", "established", "released"]) assert.notEqual(v.closingBlocked(item({ state })), null, state);
assert.deepEqual([v.EXTENSION_HOURS[0], v.EXTENSION_HOURS.at(-1)], [1, 24]);
assert.deepEqual(v.extensionProblems("3", "دلیل"), {});
assert.deepEqual(Object.keys(v.extensionProblems("", " ab ")), ["hours", "reason"]);
for (const hours of ["0", "25", "1.5", "x"]) assert.ok(v.extensionProblems(hours, "دلیل").hours, hours);
assert.match(v.windowEnd(item(), 1), /۱ ساعت پس از ثبت/);
for (const hours of [2, 24]) assert.match(v.windowEnd(item(), hours), /با سقف زمان بررسی/);

assert.match(v.stepFacts(step()), /هیچ‌یک از دو طرف/);
assert.match(v.stepFacts(step({ step: "extended", detail: { hours: 5, ends_at: AT } })), /^۵ ساعت، تا /);
assert.match(v.stepFacts(step({ step: "window_restarted", detail: { ends_at: AT } })), /مهلت تمدید از نو شروع شد، تا /);
assert.doesNotMatch(v.stepWord("window_restarted"), /ناشناخته/);
assert.equal(v.stepFacts(step({ step: "noted", detail: null })), null);
// D-353: the record itself says whether the end of a case released the allocation; the words follow it and never guess.
assert.doesNotMatch(v.stepWord("cancelled"), /ناشناخته/);
for (const name of ["limit_passed", "cancelled"]) assert.match(v.stepFacts(step({ step: name, detail: { released: true } })), /آزاد شد و ذخیره‌ای دعوت نمی‌شود/, name);
for (const detail of [{ released: false }, {}, null]) {
  assert.match(v.stepFacts(step({ step: "limit_passed", detail })), /چیزی آزاد نشد/);
  assert.equal(v.stepFacts(step({ step: "cancelled", detail })), null);
}
assert.ok(MARKET_REASON_LABELS.organizer_not_confirmed);
assert.equal(v.stepFacts(step({ detail: { reason: "later" } })), null);

// Every refusal of the service has its own words and is certainly not executed.
for (const [code, status] of [...v.REVIEW_STALE.map((code) => [code, 409]), ["NOTE_REQUIRED", 400], ["EXTENSION_HOURS_INVALID", 400],
  ["CONFIRMATION_NOT_AVAILABLE", 503], ["CONFIGURATION_UNAVAILABLE", 503], ["CONFIGURATION_INVALID", 503]]) {
  assert.equal(commandOutcome(status, code), "refused", code);
  assert.match(marketErrorLabel(code, status), /ثبت نشد|انجام نشد|انتخاب کنید|بنویسید/, code);
  assert.doesNotMatch(marketErrorLabel(code, status), /[A-Z_]{4,}|\(\d+\)/, code);
}
console.log("confirmation-review-view.test.cjs: ok");
