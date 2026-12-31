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

// The two bases of the case numbers: `counts` also holds what waits for the applicant.
const split = (items, total, counts) => d.splitCases({ items: items.map((caseKind) => ({ caseKind })), total, counts });
assert.deepEqual(split(["a", "b"], 2, { a: 6, b: 1 }), { review: 2, applicant: 5, kinds: [{ kind: "a", open: 6, review: 1 }, { kind: "b", open: 1, review: 1 }] });
assert.deepEqual(split(["a"], 30, { a: 40 }), { review: 30, applicant: 10, kinds: [{ kind: "a", open: 40, review: null }] }, "a list that is cut splits no kind");
assert.equal(split(["a", "a"], 2, { a: 1 }).kinds[0].review, null, "answers that contradict each other are not drawn");
const line = (...entries) => d.servicesWords(entries.map(([tone, state = "ready"]) => ({ state, health: tone ? { tone } : null })));
assert.equal(line(["good"], ["good"]), "همه سالم");
assert.equal(line(["good"], ["bad"], ["unsure"], [null, "failed"]), "۱ مانع، ۱ نیازمند توجه، ۱ بدون پاسخ");
assert.equal(line([null, "loading"]), null);

// The sentence is never calmer than what was read.
const say = (states, rest = {}) => d.verdict({ states, faults: 0, late: 0, work: 0, more: false, services: true, ...rest });
assert.equal(say(["ready", "loading"]).tone, "loading");
assert.equal(say(["failed", "restricted", "off"]).tone, "unknown");
assert.equal(say(["off"]).tone, "unknown");
assert.equal(say(["ready", "off"]).tone, "calm");
assert.match(say(["ready", "failed"]).note, /خوانده نشد/);
assert.match(say(["ready"]).note, /اختلالی/);
assert.equal(say(["ready"], { services: false }).note, null, "nothing about faults when no service was read");
assert.deepEqual(d.orderServices([{ id: 1, health: { tone: "good" } }, { id: 2, health: null }, { id: 3, health: { tone: "bad" } }]).map((s) => s.id), [3, 2, 1]);
assert.equal(say(["ready"], { work: 3 }).tone, "work");
assert.equal(say(["ready"], { work: 3, late: 1 }).tone, "bad");
assert.match(say(["ready"], { work: 100, more: true }).title, /بیش از/);

const now = Date.parse("2026-12-20T12:00:00Z");
assert.equal(d.elapsed("2026-12-20T00:00:00Z", "2026-12-21T00:00:00Z", now), 50);
assert.equal(d.elapsed("2026-12-21T00:00:00Z", "2026-12-22T00:00:00Z", now), 0);
assert.equal(d.untilWords("2026-12-20T11:00:00Z", now), null);
assert.equal(d.untilWords("2026-12-20T15:30:00Z", now), "۳ ساعت");

console.log("dashboard.test.cjs: ok");
