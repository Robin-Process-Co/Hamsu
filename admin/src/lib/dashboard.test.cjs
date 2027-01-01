/** What the dashboard concludes from the reads of other pages. */
const assert = require("assert");
const path = require("path");
const { register } = require("ts-node");

register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});
const d = require("./dashboard.ts");

// Half an answer is not an answer.
const row = { verificationCaseId: "c1", caseKind: "authority", applicantName: null, updatedAt: "2026-12-20T00:00:00.000Z" };
assert.equal(d.parseCases({ items: [row], total: 1, counts: { authority: 1 } }).items.length, 1);
assert.equal(d.parseCases({ items: [row, { ...row, updatedAt: "?" }], total: 2, counts: {} }), null);
assert.equal(d.parseCases({ items: [], counts: {} }), null);
assert.equal(d.parseOpportunities({ items: [] }), null);
assert.equal(d.parseOpportunities({ items: [], nextCursor: "x" }).more, true);
assert.equal(d.parseIncidents({}), null);
assert.deepEqual(d.parseIncidents([]), []);
assert.equal(d.parseActivity({ items: [] }), null);

// A passed limit leads, then age, then unknown age.
const work = (id, since, late = false) => ({ id, since, late });
assert.deepEqual(
  d.orderWork([work("none", null), work("new", "2026-12-20T00:00:00Z"), work("late", "2026-12-21T00:00:00Z", true), work("old", "2026-12-01T00:00:00Z"), work("none2", null)]).map((w) => w.id),
  ["late", "old", "new", "none", "none2"],
);

// Only what waits for the operator is work.
const review = (state, limitPassedAt = null) => ({ allocationId: state, state, openingReason: "both_not_confirmed", openedAt: "2026-12-20T00:00:00Z", limitPassedAt });
assert.deepEqual(d.confirmationWork([review("in_review", "2026-12-21T00:00:00Z"), review("extended"), review("establishment_pending")]).map((w) => [w.id, w.late]), [["in_review", true]]);
const draft = (status, approvalValid = false) => ({ draftId: status, settingKey: "k", status, approvalValid, updatedAt: "2026-12-20T00:00:00Z" });
assert.deepEqual(d.draftWork({ settings: [], drafts: [draft("draft"), draft("pending_approval"), draft("approved", true), draft("approved")] }).map((w) => w.state), ["منتظر تأیید", "تأییدشده، منتظر انتشار"]);

// No history, one old failure and a failure now are three different things.
const mail = (...statuses) => d.emailHealth({ items: statuses.map((status) => ({ status, attemptedAt: "2026-12-20T00:00:00Z" })) }).tone;
assert.deepEqual([mail(), mail("smtp_accepted"), mail("smtp_accepted", "smtp_send_failed"), mail("smtp_send_failed", "smtp_accepted")], ["unsure", "good", "unsure", "bad"]);

// Enabled is not proven.
assert.equal(d.finnotechHealth({ configured: true, credentialCheck: "yes", enabled: 2, proven: 1 }).tone, "unsure");
assert.equal(d.finnotechHealth({ configured: true, credentialCheck: "yes", enabled: 0, proven: 0 }).tone, "unsure");
assert.equal(d.configHealth({ current: { configVersionId: null, versionNo: 0 }, consumers: [] }).tone, "bad");
assert.equal(d.configHealth({ current: { configVersionId: "v", versionNo: 2 }, consumers: [{ appliedVersionNo: 1 }] }).tone, "unsure");
const legal = (terms, privacy) => d.legalHealth({ documents: [{ kind: "terms", current: {}, inEffect: terms }, { kind: "privacy", current: {}, inEffect: privacy }] }).tone;
assert.deepEqual([legal(true, true), legal(true, false)], ["good", "bad"]);
// On Test/Stage registration rests on the two test texts, whatever the state of the real ones.
const legalTest = (real, terms, privacy) => d.legalHealth({ documents: [
  ...["terms", "privacy"].map((kind) => ({ kind, current: real ? {} : null, inEffect: real })), { kind: "test_terms", current: {}, inEffect: terms }, { kind: "test_privacy", current: {}, inEffect: privacy },
] });
assert.deepEqual([legalTest(false, true, true), legalTest(true, true, true), legalTest(true, true, false), legalTest(true, false, false)].map((health) => health.tone), ["good", "good", "bad", "bad"]);
assert.match(legalTest(true, true, true).state, /آزمایشی/, "test registration is never shown as the real one");

// The two bases of the case numbers: `counts` also holds what waits for the applicant.
const split = (items, total, counts) => d.splitCases({ items: items.map((caseKind) => ({ caseKind })), total, counts });
assert.deepEqual(split(["a", "b"], 2, { a: 6, b: 1 }), { review: 2, applicant: 5, kinds: [{ kind: "a", open: 6, review: 1 }, { kind: "b", open: 1, review: 1 }] });
assert.deepEqual(split(["a"], 30, { a: 40 }), { review: 30, applicant: 10, kinds: [{ kind: "a", open: 40, review: null }] }, "a list that is cut splits no kind");
assert.equal(split(["a", "a"], 2, { a: 1 }).kinds[0].review, null, "answers that contradict each other are not drawn");
const line = (...entries) => d.servicesWords(entries.map(([tone, state = "ready"]) => ({ state, health: tone ? { tone } : null })));
assert.equal(line(["good"], ["good"]), "همه سالم");
assert.equal(line(["good"], ["bad"], ["unsure"], [null, "failed"]), "۱ مانع، ۱ نیازمند توجه، ۱ بدون پاسخ");
assert.equal(line([null, "loading"]), null);
assert.equal(line(["good"], ["good", "failed"]), "۱ تازه خوانده نشد", "an old answer does not say that a service is well");
assert.equal(line(["bad", "failed"], ["good"]), "۱ مانع، ۱ تازه خوانده نشد");

// The lists of one area: a cut one gives its number only as the least, and only fresh and whole ones say that nothing waits.
const list = (state, cut = false) => ({ area: "identity", cut, source: { state: state === "stale" ? "failed" : state, data: ["ready", "stale"].includes(state) ? {} : null } });
const counted = (n, ...lists) => d.countWords(d.listsState(lists), n);
assert.deepEqual([counted(25, list("ready", true)), counted(25, list("ready")), counted(0, list("ready"))], ["۲۵+", "۲۵", "۰"]);
assert.deepEqual([counted(0, list("ready", true)), counted(0, list("failed")), counted(0, list("ready"), list("failed")), counted(2, list("ready"), list("failed"))], ["—", "—", "—", "۲+"]);
assert.deepEqual([counted(0, list("ready"), list("loading")), counted(2, list("ready"), list("loading"))], ["—", "۲+"], "a list that is still being read is not a zero");
const empty = (...lists) => d.emptyWords(d.listsState(lists), true);
assert.equal(empty(list("ready")), "در این بخش کاری منتظر اقدام نیست.");
assert.equal(empty(list("failed")), "این بخش خوانده نشد.");
for (const other of [list("stale"), list("failed"), list("ready", true)]) assert.doesNotMatch(empty(list("ready"), other), /در این بخش کاری منتظر اقدام نیست/);
assert.match(empty(list("stale")), /در خواندن قبلی/);
assert.match(empty(list("stale"), list("failed")), /قبلی.*خوانده نشد/, "an old list does not hide one that was never read");

// The time over the page is that of the oldest answer it shows.
assert.equal(d.oldestRead([{ data: {}, readAt: 20 }, { data: {}, readAt: 10 }, { data: null, readAt: 5 }, { data: {}, readAt: null }]), 10);
assert.equal(d.oldestRead([{ data: null, readAt: null }]), null);

// The sentence is never calmer than what was read.
const reads = (states) => states.map((state) => ({ state: state === "stale" ? "failed" : state, data: ["ready", "stale"].includes(state) ? {} : null }));
/** `lists` are the reads that work comes from, `others` the services. */
const say = (lists, rest = {}, others = []) => d.verdict({ all: reads([...lists, ...others]), lists: reads(lists), faults: 0, attention: 0, late: 0, work: 0, more: false, services: true, ...rest });
const NOTHING_WAITS = /کاری منتظر اقدام نیست/;
const NO_FAULT = /اختلالی .*دیده نشد/;
assert.equal(say(["ready", "loading"]).tone, "loading");
assert.equal(say(["failed", "restricted", "off"]).tone, "unknown");
assert.equal(say(["off"]).tone, "unknown");
const calm = say(["ready", "off"], {}, ["ready"]);
assert.equal(calm.tone, "calm");
assert.match(calm.title, NOTHING_WAITS);
assert.match(calm.note, NO_FAULT);
assert.equal(say(["ready"], { services: false }).note, null, "nothing about faults when no service was read");
// A list of work that is missing, refused or old: the title never says that nothing waits, and nothing says that all is well.
for (const gap of ["failed", "restricted", "stale"]) {
  const said = say(["ready", gap], {}, ["ready"]);
  assert.equal(said.tone, "partial", gap);
  assert.doesNotMatch(said.title, NOTHING_WAITS, gap);
  assert.doesNotMatch(`${said.title} ${said.note}`, NO_FAULT, gap);
  const other = say(["ready"], {}, ["ready", gap]);
  assert.equal(other.tone, "partial", `a service: ${gap}`);
  assert.match(other.title, /ولی/, `a service: ${gap}`);
  assert.doesNotMatch(`${other.title} ${other.note}`, NO_FAULT, `a service: ${gap}`);
}
assert.match(say(["ready", "failed"]).note, /۱ بخش خوانده نشد/);
assert.match(say(["ready", "stale"]).note, /۱ بخش تازه خوانده نشد و از خواندن قبلی است/);
assert.doesNotMatch(say(["ready", "stale"]).note, /در این جمع‌بندی نیست/, "old figures do count");
assert.match(say(["ready", "failed"], { work: 3 }).title, /^دست‌کم ۳/);
assert.match(say(["ready"], { faults: 1 }, ["failed"]).title, /^دست‌کم ۱/);
assert.match(say(["ready", "stale"], { faults: 1, work: 2 }).note, /۲ کار.*از خواندن قبلی/);
// A service that asks for attention is no fault, and not "no fault" either.
for (const rest of [{ attention: 2 }, { attention: 2, work: 1 }, { attention: 2, faults: 1 }]) {
  const said = say(["ready"], rest, ["ready"]);
  assert.notEqual(said.tone, "calm");
  assert.match(said.note, /۲ سرویس نیازمند توجه/);
  assert.doesNotMatch(said.note, NO_FAULT);
}
// An account that sees no list of work hears nothing about work.
assert.deepEqual([say([], {}, ["ready"]), say([], { attention: 1 }, ["ready"]), say([], {}, ["ready", "failed"])].map((v) => v.tone), ["calm", "attention", "partial"]);
assert.ok([say([], {}, ["ready"]), say([], { attention: 1 }, ["ready"]), say([], {}, ["ready", "failed"])].every((v) => !v.title.includes("کاری")));
assert.deepEqual(["admin.legal.list", "admin.legal.text", "kyc.case.view", "admin.legal.publish", "admin.legal.save"].map(d.isLook), [true, true, true, false, false]);
assert.deepEqual(d.orderServices([{ id: 1, health: { tone: "good" } }, { id: 2, health: null }, { id: 3, health: { tone: "bad" } }]).map((s) => s.id), [3, 2, 1]);
assert.equal(say(["ready"], { work: 3 }).tone, "work");
assert.equal(say(["ready"], { work: 3, late: 1 }).tone, "bad");
assert.match(say(["ready"], { work: 100, more: true }).title, /بیش از/);
assert.doesNotMatch(say(["ready"], { more: true }).title, NOTHING_WAITS, "a list that was cut is not an empty one");

const now = Date.parse("2026-12-20T12:00:00Z");
assert.equal(d.elapsed("2026-12-20T00:00:00Z", "2026-12-21T00:00:00Z", now), 50);
assert.equal(d.elapsed("2026-12-21T00:00:00Z", "2026-12-22T00:00:00Z", now), 0);
assert.equal(d.untilWords("2026-12-20T11:00:00Z", now), null);
assert.equal(d.untilWords("2026-12-20T15:30:00Z", now), "۳ ساعت");
const run = (opportunityId, endTime, status = "open") => ({ opportunityId, endTime, status });
const runs = [run("past", "2026-12-20T11:00:00Z"), run("late", "2026-12-22T00:00:00Z"), run("ended", "2026-12-20T10:00:00Z", "ended"), run("next", "2026-12-20T15:00:00Z")];
assert.deepEqual(d.runningFirst(runs, now).map((item) => item.opportunityId), ["next", "late", "past"], "one past its end comes after every live one");
assert.deepEqual(d.runningFirst(runs, now + 4 * 3_600_000).map((item) => item.opportunityId), ["late", "past", "next"], "the order follows the clock");

console.log("dashboard.test.cjs: ok");
