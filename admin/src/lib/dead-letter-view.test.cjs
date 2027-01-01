const assert = require("node:assert/strict");
const path = require("node:path");
require("ts-node").register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});
const view = require("./dead-letter-view.ts");

const at = "2027-01-01T08:00:00.000Z";
const letter = { eventId: "e", eventType: "competition.closed_no_winner", aggregateId: "o", eventTime: at, deadAt: at, deadReason: "delivery_limit", sha256: "a", copies: 1, refusal: null };
const unreadable = { ...letter, eventId: null, eventType: null, aggregateId: null, eventTime: null, deadAt: null, deadReason: null, refusal: "DEAD_LETTER_UNREADABLE" };
const list = (letters, more = {}) => ({ queue: "q", readAt: at, letters, ...more });
assert.equal(view.parseDeadLetters(list([letter, unreadable])).letters.length, 2);
// A missing refusal, or one beside missing fields, must never read as "may be applied again".
for (const broken of [null, {}, list(null), list([null]), list([], { readAt: "later" }), list([{ ...letter, refusal: undefined }]), list([{ ...letter, refusal: "" }]), list([{ ...letter, refusal: false }]),
  list([{ ...unreadable, refusal: null }]), list([{ ...letter, sha256: undefined }]), list([{ ...letter, copies: "1" }]), list([{ ...letter, deadAt: undefined }])]) {
  assert.equal(view.parseDeadLetters(broken), null, JSON.stringify(broken));
}

const request = { commandId: "c", eventId: "e", eventType: letter.eventType, aggregateId: "o", eventTime: at, sha256: "a", reason: "r", requestedBy: "p", requestedAt: at, confirmBy: at, confirmedAt: null, state: "requested", endedAt: null, removed: false };
const requests = (commands, more = {}) => ({ open: true, commands, ...more });
assert.equal(view.parseReplayRequests(requests([request])).commands.length, 1);
assert.equal(view.parseReplayRequests(requests([], { open: false })).open, false);
for (const broken of [null, {}, requests(null), requests([null]), requests([], { open: "true" }), requests([{ ...request, state: "done" }]), requests([{ ...request, removed: undefined }]), requests([{ ...request, confirmBy: "soon" }]), requests([{ ...request, confirmedAt: undefined }])]) {
  assert.equal(view.parseReplayRequests(broken), null, JSON.stringify(broken));
}
assert.equal(view.waitingRequest(letter, [{ ...request, state: "expired" }, { ...request, sha256: "b" }]), null);
assert.equal(view.waitingRequest(letter, [{ ...request, sha256: "b" }, request]), request);
// The list is newest first. Only a later run with an end of its own settles one without a known end.
for (const [states, unknown] of [[["unknown"], true], [["requested", "unknown"], true], [["expired", "requested", "unknown"], true], [["refused", "unknown"], true],
  [["applied", "unknown"], false], [["no_effect", "unknown"], false], [["already_applied", "unknown"], false], [["unknown", "applied"], true], [["refused"], false]]) {
  assert.equal(view.endUnknown(letter, states.map((state) => ({ ...request, state }))), unknown, states.join());
}
assert.equal(view.endUnknown(letter, [{ ...request, sha256: "b", state: "unknown" }]), false);

const states = ["requested", "expired", "applied", "already_applied", "no_effect", "refused", "unknown"].map((state) => view.requestState({ state, removed: true }, "رقابت"));
assert.equal(new Set(states.map((state) => state.text)).size, 7);
assert.deepEqual(states.filter((state) => state.tone === "good").map((state) => state.text), ["اجرا شد"], "only an applied event is good news");
assert.match(view.requestState({ state: "applied", removed: false }, "فرصت").meaning, /هنوز در صف است/);

assert.match(view.requestState({ state: "unknown", removed: false }, "رقابت").meaning, /وضعیت رقابت را ببینید/);

const refusals = ["UNREADABLE", "FINANCIAL", "NOT_ALLOWED", "AMBIGUOUS", "ORDER", "TOO_LATE", "NOT_CHECKED"].map((name) => `DEAD_LETTER_${name}`);
assert.equal(new Set([...refusals, "OTHER"].map(view.refusalText)).size, 8);
assert.ok([...refusals, "OTHER"].every((code) => !/چیزی/.test(view.refusalText(code))), "a cause in the list says nothing about an earlier run");
assert.deepEqual(["DEAD_LETTER_NOT_CHECKED", "DEAD_LETTER_ORDER", "OTHER"].map((code) => view.refusalState(code).tone), ["unsure", "plain", "plain"], "not looked up is not refused");
const answers = ["REPLAY_CLOSED", "CHANGED", "COMMAND_NOT_FOUND", "COMMAND_OF_ANOTHER", "COMMAND_USED", "COMMAND_EXPIRED", "NOT_APPLIED", "QUEUE_ABSENT"].map((name) => `DEAD_LETTER_${name}`);
for (const code of [...refusals, ...answers, "DEAD_LETTERS_BUSY", "DEAD_LETTERS_TOO_MANY", "DEAD_LETTERS_UNAVAILABLE", "REASON_REQUIRED", "VALIDATION", "SUPER_ADMIN_ONLY"]) {
  assert.doesNotMatch(view.deadLetterError(code, 409), /409/, code);
}
assert.match(view.deadLetterError("constructor", 409), /409/);
assert.match(view.deadLetterError(null, 503), /این تلاش چیزی را اجرا نکرد/);
assert.ok([...view.READ_CODES.values()].every(Boolean) && view.READ_CODES.size === 5);
assert.ok([...view.READ_CODES.values()].every((text) => !/اجرا/.test(text)), "a failed reading says nothing about a command");
assert.deepEqual(["DEAD_LETTERS_BUSY", "DEAD_LETTER_COMMAND_OF_ANOTHER", "DEAD_LETTER_NOT_CHECKED", null, "DEAD_LETTER_NOT_APPLIED", "DEAD_LETTER_FINANCIAL", "DEAD_LETTER_COMMAND_USED"].map(view.staysAsShown), [true, true, true, true, false, false, false]);

assert.equal(view.isOfOpportunity({ ...letter, eventType: "opportunity.published", refusal: "DEAD_LETTER_ORDER" }), true);
const named = ["opportunity.published", "opportunity.activated", "opportunity.cancelled", "opportunity.participant_compliance_changed", letter.eventType].map(view.eventName);
assert.equal(new Set([...named, view.eventName("other")]).size, 6);
assert.deepEqual([["competition", "opportunity.published"], ["competition", "opportunity.activated"], ["competition", "opportunity.cancelled"], ["opportunity", "opportunity.published"]].map((pair) => view.needsOpportunityLook(...pair)), [true, true, false, false]);
assert.deepEqual(Object.keys(view.PLACES), [...view.DEAD_LETTER_SERVICES]);
assert.equal(view.eventName(null), "پیام ناخوانا");
assert.equal(view.eventName("constructor"), "رویداد دیگر");
assert.deepEqual([letter, { ...letter, refusal: "DEAD_LETTER_UNREADABLE" }, { ...letter, eventType: "config.published", refusal: "DEAD_LETTER_NOT_ALLOWED" }, unreadable].map(view.isOfOpportunity), [true, false, false, false]);
assert.equal(view.causeName(null), "نامشخص");
assert.ok(view.reasonProblem(` ${"r".repeat(9)} `) && view.reasonProblem("r".repeat(2001)) && view.reasonProblem("r".repeat(10)) === undefined);
console.log("dead-letter-view.test.cjs: ok");
