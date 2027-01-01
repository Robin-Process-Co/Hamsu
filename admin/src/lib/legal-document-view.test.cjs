const assert = require("node:assert/strict");
const path = require("node:path");
require("ts-node").register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});
const legal = require("./legal-document-view.ts");

// What is typed: an empty line starts a paragraph, a single line break stays, and what the service refuses is replaced.
const sections = { fa: [{ title: "یک", paragraphs: ["الف\nب", "پ"] }], en: [{ title: "One", paragraphs: ["A", "B"] }] };
assert.deepEqual(legal.toContent(legal.toTextForm(sections)), sections);
assert.deepEqual(legal.toContent({ fa: [{ id: 1, title: " یک\nدو ", body: "الف\tب\r\n \r\n\r\nپ\u000bت\n\n" }], en: [] }),
  { fa: [{ title: "یک دو", paragraphs: ["الف ب", "پ\nت"] }], en: [] });
const consent = { textFa: "متن", textEn: "Text", checkboxFa: "می‌پذیرم", checkboxEn: "I agree" };
assert.deepEqual(legal.toContent(legal.toTextForm(consent)), consent);

// Empty places by name; none in a complete text.
assert.deepEqual(legal.missingParts(sections), []);
assert.deepEqual(legal.missingParts(consent), []);
assert.equal(legal.missingParts({ ...consent, checkboxEn: " " }).length, 1);
assert.equal(legal.missingParts({ fa: [{ title: "", paragraphs: [] }], en: [] }).length, 3);
assert.equal(legal.sectionsDiffer(sections), false);
assert.equal(legal.sectionsDiffer({ fa: [...sections.fa, ...sections.fa], en: sections.en }), true);

// What is saved.
const form = { text: legal.toTextForm(sections), validFrom: "", requiresAcceptance: false, changeNote: " یادداشت " };
assert.deepEqual(legal.saveBody("terms", "d1", 3, form), { kind: "terms", draftId: "d1", baseRevision: 3, content: sections, validFrom: null, requiresAcceptance: false, changeNote: "یادداشت" });
assert.equal("draftId" in legal.saveBody("terms", null, 0, form), false, "a new draft has no identifier yet");
assert.equal(legal.saveBody("passport", null, 0, { ...form, text: consent }).requiresAcceptance, true, "a consent text always asks again");
assert.equal(legal.saveProblem(form), null);
assert.equal(legal.saveProblem({ ...form, changeNote: "  " }).field, "changeNote");
assert.equal(legal.saveProblem({ ...form, validFrom: "1405/12/30" }).field, "validFrom", "a day that does not exist is not saved as no day");
assert.equal(legal.saveProblem({ ...form, validFrom: "2027-01-10" }), null);
assert.equal(legal.saveProblem({ ...form, text: { fa: [{ id: 1, title: "x", body: "x".repeat(200_001) }], en: [] } }).field, "text");

const draft = {
  draftId: "d1", kind: "terms", status: "draft", revision: 4, isAuthor: true,
  shown: { revision: 4, content: sections, validFrom: null, requiresAcceptance: false, complete: true },
  revisions: [{ revision: 4, changeNote: "یادداشت", writtenBy: "operator", writtenAt: "2026-12-31T08:00:00.000Z" }],
  events: [{ revision: 3, action: "returned", operatorId: "operator", reason: "دلیل", approvalReference: null, legalReviewReference: null, version: null, soleApproval: null, at: "2026-12-31T08:00:00.000Z" }],
};
assert.equal(legal.holdsForm(draft, form), true);
for (const other of [{ changeNote: "دیگر" }, { validFrom: "2027-01-10" }, { requiresAcceptance: true }, { text: legal.toTextForm({ ...sections, en: [] }) }]) {
  assert.equal(legal.holdsForm(draft, { ...form, ...other }), false, JSON.stringify(other));
}

// An answer that cannot be read for certain is not shown.
assert.equal(legal.parseDraft(draft), draft);
for (const broken of [null, {}, { ...draft, status: "other" }, { ...draft, isAuthor: undefined }, { ...draft, kind: "passport" }, { ...draft, shown: { ...draft.shown, content: { fa: [], en: [{ title: 1, paragraphs: [] }] } } },
  { ...draft, events: [{ ...draft.events[0], action: "toString" }] }, { ...draft, revisions: [{}] }]) {
  assert.equal(legal.parseDraft(broken), null, JSON.stringify(broken));
}
const entry = { kind: "terms", current: null, next: { version: "1", validFrom: "2027-01-10" }, inEffect: false, draft: null };
const list = { documents: [entry], mayWrite: true, mayPublish: false, approvesAlone: false };
assert.equal(legal.parseList(list), list);
for (const broken of [{ ...list, mayPublish: undefined }, { ...list, documents: [{ ...entry, kind: "other" }] }, { ...list, documents: [{ ...entry, current: {} }] }, { ...list, documents: [{ ...entry, draft: undefined }] }]) {
  assert.equal(legal.parseList(broken), null, JSON.stringify(broken));
}
assert.deepEqual(legal.parseReport({ texts: [] }), []);
assert.equal(legal.parseReport({ texts: [{ kind: "terms", version: "1", accounts: 2, accepted: 3, waiting: -1 }] }), null);
assert.equal(legal.parseVersions({ versions: [{}] }), null);
assert.deepEqual(legal.parseText({ kind: "passport", version: "1", content: consent }), consent);
assert.equal(legal.parseText({ kind: "terms", version: "1", content: consent }), null);

// A published text that nobody is asked for is not called in force.
const current = { version: "1", validFrom: "2026-12-01" };
assert.equal(legal.forceState(entry).tone, "unsure");
assert.equal(legal.forceState({ ...entry, current, inEffect: true }).tone, "good");
assert.notEqual(legal.forceState({ ...entry, current }).note, legal.forceState({ ...entry, kind: "passport", current }).note);

for (const code of ["DRAFT_CHANGED", "DRAFT_NOT_OPEN", "DRAFT_INCOMPLETE", "VALID_FROM_PASSED", "VALID_FROM_TOO_EARLY", "FIRST_VERSION_ASKS_EVERYBODY", "DRAFT_NOT_SUBMITTED", "SECOND_PERSON_REQUIRED", "PRIVACY_NOT_PUBLISHED", "TEST_LABEL_MISSING", "TEST_TEXTS_CLOSED"]) {
  assert.notEqual(legal.legalError(code, 409), legal.legalError(null, 409), code);
}
// A test text has the shape of the terms, and words of its own.
assert.deepEqual(legal.LEGAL_KINDS.filter(legal.isConsentKind), ["identity_video", "passport", "company_documents"]);
assert.deepEqual(legal.LEGAL_KINDS.filter(legal.isTestKind), ["test_terms", "test_privacy"]);
assert.deepEqual(legal.parseText({ kind: "test_terms", version: "1", content: sections }), sections);
assert.equal(legal.forceState({ ...entry, kind: "test_terms", current, ended: true }).label, "پایان‌یافته");
assert.equal(legal.forceState({ ...entry, kind: "test_terms", current, ended: false }).tone, "wait");
assert.equal(legal.parseList({ ...list, documents: [{ ...entry, ended: "yes" }] }), null);
assert.equal(new Set(["terms", "passport", "test_terms"].map((kind) => legal.forceState({ ...entry, kind, current }).note)).size, 3);
for (const kind of ["test_terms", "test_privacy"]) assert.match(legal.KIND_LABELS[kind], /آزمایشی/);
assert.match(legal.legalError(null, 503), /چیزی عوض نشد/);
assert.equal(legal.readKind("toString"), null);
console.log("legal-document-view.test.cjs: ok");
