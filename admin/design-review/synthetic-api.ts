/**
 * SYNTHETIC Admin design-review API (admin-design-system.md §1.8 evidence). Not production code.
 *
 * `build.sh` copies the Admin app into a throwaway directory, deletes every real BFF route under
 * `src/pages/api/` and installs this file as the only API route. It answers with invented
 * records so the real Admin pages render authenticated layouts. It reaches no identity service,
 * Keycloak, Vault, SMTP server or Finnotech, holds no credential and persists nothing.
 */
import type { NextApiRequest, NextApiResponse } from "next";

const NOW = Date.parse("2026-12-21T07:30:00.000Z");
const at = (hours: number) => new Date(NOW + hours * 3_600_000).toISOString();

const PERMISSIONS = [
  "smtp:manage",
  "registration_email_delivery:view",
  "finnotech:manage",
  "identity:users:view",
  "identity:organizations:view",
  "kyc:queue:view",
  "kyc:preliminary:review",
  "kyc:decide",
  "config:view",
  "opportunity:review",
  "competition:monitor",
  "result_confirmation:view",
  "audit:view",
  "system_monitoring:view",
  "legal_text:view",
  "kyc:evidence_policy:prepare",
  "kyc:evidence_policy:approve",
  "invoice:view",
  "payment:confirm",
];

/** Requests about a person's own data: invented, one in each state. */
const privacyId = (n: number) => `00000000-0000-4000-8000-0000000009f${n}`;
const PRIVACY_REQUESTS = [
  { id: privacyId(1), reference: "PR-SYNTHETIC1", type: "deletion", status: "received", createdAt: at(-60) },
  { id: privacyId(2), reference: "PR-SYNTHETIC2", type: "correction", status: "in_review", createdAt: at(-30) },
  { id: privacyId(3), reference: "PR-SYNTHETIC3", type: "copy", status: "answered", createdAt: at(-200) },
  { id: privacyId(4), reference: "PR-SYNTHETIC4", type: "account_closure", status: "declined", createdAt: at(-300) },
];
const TEST_ACCOUNT = {
  current: true, addedBy: "00000000-0000-4000-8000-0000000000a1", testVerifiedBy: null, testVerifiedAt: null, testVerifyReason: null, endedBy: null, endedAt: null, endReason: null,
};
const TEST_ACCOUNTS = [
  { ...TEST_ACCOUNT, id: "00000000-0000-4000-8000-0000000009e1", userAccountId: "00000000-0000-4000-8000-000000000101", reason: "برگزارکنندهٔ ساختگی برای دیدن چیدمان صفحه.", addedAt: at(-50), endsAt: at(118),
    testVerifiedBy: TEST_ACCOUNT.addedBy, testVerifiedAt: at(-49), testVerifyReason: "دلیل ساختگی." },
  { ...TEST_ACCOUNT, id: "00000000-0000-4000-8000-0000000009e2", userAccountId: "00000000-0000-4000-8000-000000000102", reason: "شرکت‌کنندهٔ ساختگی.", addedAt: at(-60), endsAt: at(108) },
  { ...TEST_ACCOUNT, id: "00000000-0000-4000-8000-0000000009e3", userAccountId: "00000000-0000-4000-8000-000000000104", reason: "شرکت‌کنندهٔ ساختگی.", current: false, addedAt: at(-400), endsAt: at(-232),
    endedBy: TEST_ACCOUNT.addedBy, endedAt: at(-300), endReason: "پایان آزمون ساختگی." },
  { ...TEST_ACCOUNT, id: "00000000-0000-4000-8000-0000000009e4", userAccountId: "00000000-0000-4000-8000-000000000105", reason: "شرکت‌کنندهٔ ساختگی.", current: false, addedAt: at(-500), endsAt: at(-476) },
];
const IDENTITY_TEST = {
  reason: "دلیل ساختگی برای دیدن چیدمان صفحه.", costApproval: "تأیید ساختگی هزینه", openedBy: TEST_ACCOUNT.addedBy, endedBy: null, endedAt: null, endReason: null,
};
const IDENTITY_TESTS = [
  { ...IDENTITY_TEST, id: "00000000-0000-4000-8000-0000000009f1", userAccountId: "00000000-0000-4000-8000-000000000101", current: true, openedAt: at(-1), endsAt: at(1),
    asked: [{ step: "mobile_match", at: at(-0.5) }] },
  { ...IDENTITY_TEST, id: "00000000-0000-4000-8000-0000000009f2", userAccountId: "00000000-0000-4000-8000-000000000102", current: false, openedAt: at(-30), endsAt: at(-28),
    endedBy: TEST_ACCOUNT.addedBy, endedAt: at(-29), endReason: "پایان آزمون ساختگی.", asked: [{ step: "mobile_match", at: at(-29.8) }, { step: "identity_video", at: at(-29.5) }, { step: "identity_inquiry", at: at(-29.5) }] },
  { ...IDENTITY_TEST, id: "00000000-0000-4000-8000-0000000009f3", userAccountId: "00000000-0000-4000-8000-000000000102", current: false, openedAt: at(-60), endsAt: at(-58), asked: [] },
];
/** Events a service could not apply, and the requests to apply one again: invented, one of each kind. */
const DEAD_LETTER = {
  eventId: "00000000-0000-4000-8000-0000000009d1", eventType: "competition.closed_no_winner", aggregateId: "00000000-0000-4000-8000-0000000007c1", eventTime: at(-5), deadAt: at(-4),
  deadReason: "delivery_limit", sha256: "a".repeat(64), copies: 1, refusal: null as string | null,
};
const DEAD_LETTERS = [
  DEAD_LETTER,
  { ...DEAD_LETTER, eventId: "00000000-0000-4000-8000-0000000009d2", eventType: "competition.allocation_started", sha256: "b".repeat(64), copies: 2 },
  { ...DEAD_LETTER, eventId: "00000000-0000-4000-8000-0000000009d3", eventType: "payment.confirmed", sha256: "c".repeat(64), deadReason: "rejected", refusal: "DEAD_LETTER_FINANCIAL" },
  { ...DEAD_LETTER, eventId: "00000000-0000-4000-8000-0000000009d4", eventType: "competition.remainder_requested", sha256: "d".repeat(64), refusal: "DEAD_LETTER_NOT_ALLOWED" },
  { ...DEAD_LETTER, eventId: "00000000-0000-4000-8000-0000000009d5", eventType: "competition.closed_allocated", sha256: "9".repeat(3) + "f".repeat(61), refusal: "DEAD_LETTER_NOT_CHECKED" },
  { ...DEAD_LETTER, eventId: null, eventType: null, aggregateId: null, eventTime: null, sha256: "e".repeat(64), deadAt: null, deadReason: null, refusal: "DEAD_LETTER_UNREADABLE" },
];
const REPLAY = {
  eventType: DEAD_LETTER.eventType, aggregateId: DEAD_LETTER.aggregateId, eventTime: at(-80), sha256: "f".repeat(64), reason: "دلیل ساختگی برای دیدن چیدمان صفحه.",
  requestedBy: TEST_ACCOUNT.addedBy, requestedAt: at(-72), confirmBy: at(-71.75), confirmedAt: at(-71.9) as string | null, endedAt: at(-71.9) as string | null, removed: false,
};
const REPLAYS = ["applied", "already_applied", "refused", "unknown", "expired", "no_effect"].map((state, i) => ({
  ...REPLAY, commandId: `00000000-0000-4000-8000-0000000009b${i + 1}`, eventId: `00000000-0000-4000-8000-0000000009a${i + 1}`, state, removed: i < 2 || i === 5,
  ...(state === "unknown" ? { endedAt: null } : state === "expired" ? { confirmedAt: null, endedAt: null } : {}),
}));
/** The same for the competitions: the two refusals that only occur there. */
const COMPETITION_LETTERS = [
  { ...DEAD_LETTER, eventId: "00000000-0000-4000-8000-0000000009c1", eventType: "opportunity.cancelled" },
  { ...DEAD_LETTER, eventId: "00000000-0000-4000-8000-0000000009c2", eventType: "opportunity.published", sha256: "b".repeat(64), refusal: "DEAD_LETTER_ORDER" },
  { ...DEAD_LETTER, eventId: "00000000-0000-4000-8000-0000000009c3", eventType: "opportunity.activated", sha256: "c".repeat(64), refusal: "DEAD_LETTER_TOO_LATE" },
];
/** The evidence policy for foreign parties: invented rules, one version in each state. */
const EVIDENCE_RULE = { jurisdiction: "", issuingAuthority: "", characters: "letters_digits", canEstablishParty: true };
const EVIDENCE_RULES = [
  { ...EVIDENCE_RULE, partyType: "natural_person", scheme: "passport", issuingCountry: "DE", minLength: 9, maxLength: 9 },
  { ...EVIDENCE_RULE, partyType: "natural_person", scheme: "residence_identifier", issuingCountry: "IR", issuingAuthority: "SYNTHETIC_OFFICE", characters: "digits", minLength: 8, maxLength: 12 },
  { ...EVIDENCE_RULE, partyType: "legal_entity", scheme: "company_registration", issuingCountry: "DE", jurisdiction: "DE-BY", issuingAuthority: "SYNTHETIC_REGISTRY", minLength: 4, maxLength: 20 },
  { ...EVIDENCE_RULE, partyType: "legal_entity", scheme: "lei", issuingCountry: "", minLength: 20, maxLength: 20, canEstablishParty: false },
];
const EVIDENCE_VERSION = {
  isAuthor: true, preparedBy: "00000000-0000-4000-8000-0000000000a1", approvedBy: null, approvalReference: null, soleApproval: null, effectiveFrom: null, effectiveUntil: null, retiredBy: null, retireReason: null,
};
const EVIDENCE_APPROVAL = { approvedBy: EVIDENCE_VERSION.preparedBy, approvalReference: "مرجع ساختگی", soleApproval: true };
const EVIDENCE_VERSIONS = [
  { ...EVIDENCE_VERSION, version: 3, status: "draft", ruleCount: 4, preparedAt: at(-3), changeNote: "افزودن شناسهٔ جهانی شرکت، نمونهٔ ساختگی." },
  { ...EVIDENCE_VERSION, ...EVIDENCE_APPROVAL, version: 2, status: "approved", ruleCount: 3, preparedAt: at(-200), changeNote: "افزودن مدرک اقامت، نمونهٔ ساختگی.", effectiveFrom: at(-190) },
  { ...EVIDENCE_VERSION, ...EVIDENCE_APPROVAL, version: 1, status: "retired", ruleCount: 1, preparedAt: at(-700), changeNote: "نخستین نسخهٔ ساختگی.", effectiveFrom: at(-690), effectiveUntil: at(-190),
    retiredBy: EVIDENCE_VERSION.preparedBy, retireReason: "Replaced by version 2" },
];
const EVIDENCE_RIGHTS = { mayPrepare: true, mayApprove: true, approvesAlone: true };
const CATEGORY_REQUESTS = [
  { id: "00000000-0000-4000-8000-0000000009c1", reference: "CC-SYNTHETIC1", status: "received", currentCategory: "iranian_individual", targetCategory: "non_iranian_individual", createdAt: at(-50) },
  { id: "00000000-0000-4000-8000-0000000009c2", reference: "CC-SYNTHETIC2", status: "in_review", currentCategory: "non_iranian_individual", targetCategory: "iranian_individual", createdAt: at(-26) },
  { id: "00000000-0000-4000-8000-0000000009c3", reference: "CC-SYNTHETIC3", status: "approved", currentCategory: "non_iranian_individual", targetCategory: "iranian_individual", createdAt: at(-400) },
];
const categoryRequestDetail = (id: string) => {
  const found = CATEGORY_REQUESTS.find((entry) => entry.id === id);
  if (!found) return null;
  const operatorId = "00000000-0000-4000-8000-0000000000a1";
  const toIranian = found.targetCategory === "iranian_individual";
  const done = found.status === "approved";
  return {
    ...found, userAccountId: "00000000-0000-4000-8000-000000000101", reason: "دلیل ساختگی برای دیدن چیدمان صفحه.", evidence: "نام مدرک ساختگی.",
    details: toIranian ? { firstName: "نمونه", lastName: "ساختگی", nationalIdMasked: "***0000", mobileMasked: "+989***67" } : { nationality: "DE" },
    party: toIranian ? { restrictions: ["IDENTITY_EXPIRED"], feeDebt: "FEE_DEBT_OVERDUE" } : null,
    cases: [{ id: "00000000-0000-4000-8000-0000000009d1", caseKind: toIranian ? "non_iranian_identity" : "iranian_individual_kyc", status: done ? "closed" : "under_review" }],
    changes: done ? [{ from: found.currentCategory, to: found.targetCategory, byRequest: true, at: at(-300) }] : [],
    events: [
      ...(found.status === "received" ? [] : [{ status: "in_review", operatorId, answer: null, evidenceCheck: null, at: at(-20) }]),
      ...(done ? [{ status: "approved", operatorId, answer: "پاسخ ساختگی برای دیدن چیدمان صفحه.", evidenceCheck: "شرح ساختگی بررسی مدرک.", at: at(-10) }] : []),
    ],
  };
};
const privacyDetail = (id: string) => {
  const found = PRIVACY_REQUESTS.find((entry) => entry.id === id);
  if (!found) return null;
  const operatorId = "00000000-0000-4000-8000-0000000000a1";
  const closed = found.status === "answered" || found.status === "declined";
  return {
    ...found, userAccountId: "00000000-0000-4000-8000-000000000101", description: found.type === "deletion" ? "" : "توضیح ساختگی کاربر برای دیدن چیدمان صفحه.",
    events: [
      ...(found.status === "received" ? [] : [{ status: "in_review", operatorId, answer: null, authorityCheck: null, at: at(-20) }]),
      ...(closed ? [{ status: found.status, operatorId, answer: "پاسخ ساختگی برای دیدن چیدمان صفحه.", authorityCheck: found.status === "answered" ? "شرح ساختگی بررسی هویت." : null, at: at(-10) }] : []),
    ],
  };
};

/** Legal documents: invented words only, never a proposal for a text. */
const LEGAL_AUTHOR = "00000000-0000-4000-8000-0000000000a2";
const LEGAL_DRAFT = "00000000-0000-4000-8000-00000000a001";
const LEGAL_RETURNED = "00000000-0000-4000-8000-00000000a002";
const LEGAL_SECTIONS = {
  fa: Array.from({ length: 8 }, (_, i) => ({ title: `عنوان نمونهٔ ${(i + 1).toLocaleString("fa-IR")}`, paragraphs: ["این بند ساختگی است و فقط برای دیدن چیدمان صفحه نوشته شده است. هیچ شرط یا تعهدی را بیان نمی‌کند.", "بند ساختگی دوم."] })),
  en: Array.from({ length: 8 }, (_, i) => ({ title: `Sample heading ${i + 1}`, paragraphs: ["This invented paragraph only shows the layout of the page. It states no term and no promise.", "A second invented paragraph."] })),
};
const LEGAL_CONSENT = { textFa: "متن ساختگی برای دیدن چیدمان صفحه.", textEn: "", checkboxFa: "جملهٔ نمونه", checkboxEn: "Sample sentence" };
const legalDraft = (id: string, revision?: string) => {
  const returned = id === LEGAL_RETURNED;
  const event = { reason: null, approvalReference: null, legalReviewReference: null, version: null, soleApproval: null };
  return {
    draftId: id, kind: returned ? "passport" : "terms", status: returned ? "returned" : "submitted", revision: 3, isAuthor: false,
    shown: { revision: Number(revision ?? 3), content: returned ? LEGAL_CONSENT : LEGAL_SECTIONS, validFrom: returned ? null : "2027-01-10", requiresAcceptance: true, complete: !returned },
    revisions: [3, 2, 1].map((n) => ({ revision: n, changeNote: n === 1 ? "نخستین نوشته (نمونه)" : "اصلاح نگارش نمونه", writtenBy: LEGAL_AUTHOR, writtenAt: at(-10 * (4 - n)) })),
    events: [
      ...(returned ? [{ ...event, revision: 3, action: "returned", operatorId: "00000000-0000-4000-8000-0000000000a1", reason: "متن انگلیسی کامل نیست (نمونه)", at: at(-4) }] : []),
      { ...event, revision: 3, action: "submitted", operatorId: LEGAL_AUTHOR, at: at(-6) },
    ],
  };
};
const LEGAL_LIST = {
  documents: [
    { kind: "privacy", current: { version: "2", validFrom: "2026-12-01" }, next: { version: "3", validFrom: "2027-01-10" }, inEffect: true, draft: null },
    { kind: "terms", current: { version: "1", validFrom: "2026-11-01" }, next: null, inEffect: true, draft: { draftId: LEGAL_DRAFT, status: "submitted", revision: 3, updatedAt: at(-6), isAuthor: false } },
    { kind: "identity_video", current: { version: "1", validFrom: "2026-11-01" }, next: null, inEffect: false, draft: null },
    { kind: "passport", current: null, next: null, inEffect: false, draft: { draftId: LEGAL_RETURNED, status: "returned", revision: 3, updatedAt: at(-4), isAuthor: false } },
    { kind: "company_documents", current: null, next: null, inEffect: false, draft: null },
  ],
  mayWrite: true, mayPublish: true, approvesAlone: true,
};

/** Twelve invented records: two pages, one long identifier, one code without a label, one result of each kind. */
const AUDIT_ACTORS: Record<string, string> = {
  "00000000-0000-4000-8000-0000000000a1": "reviewer.synthetic",
  "00000000-0000-4000-8000-0000000000a2": "second.operator.with.a.long.synthetic.name@example.test",
};
const AUDIT: Array<[action: string, status: string, actor: string, target: string | null]> = [
  ["admin.audit.search", "success", "a1", "audit_record"],
  ["admin.kyc.case.final_decision", "success", "a1", "00000000-0000-4000-8000-000000000305"],
  ["admin.kyc.case.view", "success", "a2", "00000000-0000-4000-8000-000000000301"],
  ["admin.permission.grant.denied", "denied", "a2", "00000000-0000-4000-8000-0000000000a2:kyc:queue:view"],
  ["admin.marketplace.opportunity.cancel", "incomplete", "a1", "00000000-0000-4000-8000-000000000503"],
  ["admin.future.synthetic_action_without_a_label", "success", "a3", "synthetic-record-with-a-very-long-identifier-abcdefghij-abcdefghij-abcdefghij"],
  ["admin.login", "success", "a1", null],
  ["admin.login", "challenge", "a1", null],
  ["admin.login", "denied", "unknown", null],
  ["admin.smtp.test", "failure", "a1", "smtp:default"],
  ["admin.config.publish", "success", "a1", "config"],
  ["admin.parties.users.list.denied", "denied", "unauthenticated", "user_account"],
];

const USERS = [
  { userAccountId: "00000000-0000-4000-8000-000000000101", accountCategory: "iranian_individual", displayName: "کاربر نمونه یک", emailMasked: "u***1@example.test", registrationLifecycle: "active", status: "active", emailVerified: true, passwordConfigured: true, kycCaseStatus: "approved", createdAt: at(-900) },
  { userAccountId: "00000000-0000-4000-8000-000000000102", accountCategory: "iranian_individual", displayName: null, emailMasked: "u***2@example.test", registrationLifecycle: "active_restricted", status: "active", emailVerified: true, passwordConfigured: true, kycCaseStatus: "under_review", createdAt: at(-300) },
  { userAccountId: "00000000-0000-4000-8000-000000000103", accountCategory: "legal_entity_operator", displayName: "نماینده نمونه", emailMasked: "o***3@example.test", registrationLifecycle: "active_restricted", status: "active", emailVerified: true, passwordConfigured: true, kycCaseStatus: "correction_required", createdAt: at(-200) },
  { userAccountId: "00000000-0000-4000-8000-000000000104", accountCategory: "non_iranian_individual", displayName: null, emailMasked: "f***4@example.test", registrationLifecycle: "pending_password", status: "active", emailVerified: true, passwordConfigured: false, kycCaseStatus: "no_case", createdAt: at(-30) },
  { userAccountId: "00000000-0000-4000-8000-000000000105", accountCategory: "iranian_individual", displayName: null, emailMasked: "u***5@example.test", registrationLifecycle: "deactivated_incomplete", status: "disabled", emailVerified: false, passwordConfigured: false, kycCaseStatus: "no_case", createdAt: at(-2000) },
];

const ORGS = [
  { organizationId: "00000000-0000-4000-8000-000000000201", legalName: "شرکت نمونه پالایش آرین (مصنوعی)", countryOfIncorporation: "IR", registrationNumber: "000001", status: "active", isForeign: false, kybStatus: "approved", registeringOperatorId: USERS[2].userAccountId, registeringOperatorEmailMasked: "o***3@example.test", createdAt: at(-200) },
  { organizationId: "00000000-0000-4000-8000-000000000202", legalName: "شرکت نمونه بازرگانی کاسپین (مصنوعی)", countryOfIncorporation: "IR", registrationNumber: "000002", status: "active", isForeign: false, kybStatus: "under_review", registeringOperatorId: null, registeringOperatorEmailMasked: null, createdAt: at(-120) },
  { organizationId: "00000000-0000-4000-8000-000000000203", legalName: "Sample Gulf Trading FZE (synthetic)", countryOfIncorporation: "AE", registrationNumber: null, status: "active", isForeign: true, kybStatus: "not_started", registeringOperatorId: null, registeringOperatorEmailMasked: null, createdAt: at(-60) },
];

/** One page of a directory, narrowed the way the real lists are: search and every filter together, newest first. */
function partyPage<T extends { createdAt: string }>(rows: readonly T[], req: NextApiRequest, found: (row: T, q: string) => boolean, filters: Record<string, (row: T) => string>) {
  const q = String(req.query.q ?? "");
  const kept = rows.filter((row) => (!q || found(row, q)) && Object.entries(filters).every(([name, of]) => !req.query[name] || of(row) === req.query[name]))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const limit = Number(req.query.limit) || 25;
  const offset = Number(req.query.offset) || 0;
  return { items: kept.slice(offset, offset + limit), total: kept.length, limit, offset };
}

const QUEUE = [
  { verificationCaseId: "00000000-0000-4000-8000-000000000301", caseKind: "iranian_individual_kyc", status: "under_review", syntheticTest: true, applicantName: "کاربر نمونه دو", emailMasked: "u***2@example.test", createdAt: at(-26), updatedAt: at(-6) },
  { verificationCaseId: "00000000-0000-4000-8000-000000000302", caseKind: "company_kyb", status: "under_review", applicantName: "شرکت نمونه پالایش آرین", emailMasked: "o***3@example.test", createdAt: at(-50), updatedAt: at(-20) },
  { verificationCaseId: "00000000-0000-4000-8000-000000000303", caseKind: "ceo_kyc", status: "correction_required", applicantName: "مدیرعامل نمونه", emailMasked: "o***3@example.test", createdAt: at(-50), updatedAt: at(-4) },
  { verificationCaseId: "00000000-0000-4000-8000-000000000304", caseKind: "authority", status: "under_review", applicantName: "نماینده نمونه", emailMasked: "o***3@example.test", createdAt: at(-48), updatedAt: at(-10) },
  // Approved: listed only when that status is chosen. The representative waits, is active, or may send another video.
  { verificationCaseId: "00000000-0000-4000-8000-000000000305", caseKind: "authority", status: "approved", applicantName: "نمایندهٔ منتظر نمونه", emailMasked: "o***3@example.test", createdAt: at(-80), updatedAt: at(-30) },
  { verificationCaseId: "00000000-0000-4000-8000-000000000306", caseKind: "authority", status: "approved", applicantName: "نمایندهٔ فعال نمونه", emailMasked: "o***3@example.test", createdAt: at(-90), updatedAt: at(-40) },
  { verificationCaseId: "00000000-0000-4000-8000-000000000307", caseKind: "ceo_kyc", status: "approved", applicantName: "مدیرعامل تأییدشدهٔ نمونه", emailMasked: "o***3@example.test", createdAt: at(-80), updatedAt: at(-32) },
  { verificationCaseId: "00000000-0000-4000-8000-000000000308", caseKind: "ceo_kyc", status: "approved", applicantName: "مدیرعامل شرکت ردشدهٔ نمونه", emailMasked: "o***4@example.test", createdAt: at(-80), updatedAt: at(-34) },
];
/** Opened by address only: the registry did not confirm the person. */
const UNCONFIRMED_CASE = { verificationCaseId: "00000000-0000-4000-8000-000000000309", caseKind: "iranian_individual_kyc", status: "under_review", applicantName: "کاربر نمونه سه", emailMasked: "u***6@example.test", createdAt: at(-28), updatedAt: at(-8) };
const ACTIVE_CASE = QUEUE[5].verificationCaseId;
const REJECTED_COMPANY_CASE = QUEUE[7].verificationCaseId;

/** Same rule as the real party routes: audit history needs `audit:view`, and only its source is returned. */
function auditHistory() {
  return PERMISSIONS.includes("audit:view")
    ? { available: true, source: "admin_panel_audit" }
    : { available: false, reason: "audit:view required" };
}

function caseDetail(id: string) {
  const item = [...QUEUE, UNCONFIRMED_CASE].find((q) => q.verificationCaseId === id) ?? QUEUE[0];
  const corporate = item.caseKind === "company_kyb";
  return {
    case: {
      verificationCaseId: item.verificationCaseId,
      caseKind: item.caseKind,
      status: item.status,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      decisionReason: null,
      syntheticTest: item === QUEUE[0],
      applicant: { userAccountId: USERS[corporate ? 2 : 1].userAccountId, accountCategory: corporate ? "legal_entity_operator" : "iranian_individual", name: item.applicantName, emailMasked: item.emailMasked },
      checks: corporate
        ? [
            { checkPurpose: "company_registration", providerOperation: "company_info", result: "passed", recordedAt: at(-49), visual: null, kyb: { companyTitle: "شرکت نمونه پالایش آرین", registrationNo: "000001", registrationStatus: "فعال", registrationDate: "1394/02/20", subjectListed: true, subjectRoles: ["مدیرعامل"], signatureCategories: ["اسناد تعهدآور"], newspaperDate: "1402/05/10" } },
            { checkPurpose: "ceo_board_listing", providerOperation: "board_members", result: "passed", recordedAt: at(-49), visual: null, kyb: null },
            { checkPurpose: "authorized_signatory_listing", providerOperation: "authorized_signatories", result: "indeterminate", recordedAt: at(-48), visual: null, kyb: null },
          ]
        : [
            { checkPurpose: "national_id_mobile_ownership", providerOperation: "shahkar", result: "passed", recordedAt: at(-26), visual: null, kyb: null },
            { checkPurpose: "sms_access", providerOperation: "sms_otp", result: "passed", recordedAt: at(-26), visual: null, kyb: null },
            { checkPurpose: "visual_kyc", providerOperation: "visual_kyc", result: "passed", recordedAt: at(-7), visual: { faceVerification: "0.97", liveness: "0.94", speechSimilarity: "0.91", printLiveness: null, replayLiveness: null }, kyb: null },
            ...(item.caseKind === "authority" ? [] : [{ checkPurpose: "national_identity", providerOperation: "identification_inquiry", result: item === UNCONFIRMED_CASE ? "mismatched" : "matched", recordedAt: at(-7), visual: null, kyb: null, inquiry: { registryName: "نام نمونهٔ مرجع", recordedName: item.applicantName, lifeStatus: "alive" } }]),
          ],
      representative: item.caseKind === "authority" || item.caseKind === "ceo_kyc"
        ? { authority: item.verificationCaseId === ACTIVE_CASE ? "active" : "pending", identityEvidenceAt: at(-7), companyRejected: item.verificationCaseId === REJECTED_COMPANY_CASE }
        : null,
      firstApproval: corporate && item.status === "under_review" ? { actorId: "00000000-0000-4000-8000-000000000901", decidedAt: item.updatedAt, byViewer: false } : null,
      // Decision history holds reviewer decisions only (verification_decision_audit).
      history:
        item.status === "correction_required"
          ? [{ action: "request_missing_info", outcome: null, reason: "تصویر پشت کارت ملی خوانا نیست (نمونهٔ ساختگی).", actorId: "00000000-0000-4000-8000-000000000901", previousStatus: "under_review", newStatus: "correction_required", decidedAt: item.updatedAt }]
          : item.status === "approved"
            ? [
                { action: "approve", outcome: "approved", reason: "مدارک بررسی شد (نمونهٔ ساختگی).", actorId: "00000000-0000-4000-8000-000000000901", previousStatus: "under_review", newStatus: "approved", decidedAt: item.updatedAt },
                ...(item.verificationCaseId === ACTIVE_CASE
                  ? [{ action: "status_change", outcome: "representative_activated", reason: "مدارک بررسی شد (نمونهٔ ساختگی).", actorId: "00000000-0000-4000-8000-000000000901", previousStatus: "pending", newStatus: "active", decidedAt: item.updatedAt }]
                  : []),
              ]
            : corporate && item.status === "under_review" ? [{ action: "approve", outcome: "first_approval", reason: "اطلاعات ثبتی بررسی شد (نمونهٔ ساختگی).", actorId: "00000000-0000-4000-8000-000000000901", previousStatus: "under_review", newStatus: "under_review", decidedAt: item.updatedAt }] : [],
    },
    capabilities: { queueAccess: true, preliminaryReview: true, finalDecision: true },
  };
}

const SERVICES = ["identificationInquiry", "shahkar", "smsShahkar", "smsOtp", "chaparMessaging", "deathStatusInquiry", "visualKyc", "foreignerIdInquiry", "companyInfo", "boardMembers", "membershipMatch", "authorizedSignatories", "ocr"];
const ENABLED = new Set(["shahkar", "smsOtp", "visualKyc", "companyInfo", "boardMembers", "authorizedSignatories"]);

function finnotech() {
  const services = Object.fromEntries(SERVICES.map((k) => [k, ENABLED.has(k)]));
  const serviceStatus = Object.fromEntries(
    SERVICES.map((k) => [
      k,
      ENABLED.has(k)
        ? { contractConfirmed: true, contracted: true, configured: "yes", credentialCheck: "yes", contractEntitlement: "yes", serviceEnabled: true, operationalVerification: k === "visualKyc" ? "unknown" : "yes", state: k === "visualKyc" ? "enabled" : "operational" }
        : { contractConfirmed: k !== "ocr", contracted: false, configured: "no", credentialCheck: "unknown", contractEntitlement: "no", serviceEnabled: false, operationalVerification: "unknown", state: k === "ocr" ? "contract_clarification" : "not_contracted" },
    ]),
  );
  const readiness = Object.fromEntries(SERVICES.map((k) => [k, { lastCheckedAt: ENABLED.has(k) ? at(-3) : null, message: null, operationalAt: ENABLED.has(k) && k !== "visualKyc" ? at(-72) : null }]));
  return {
    authMode: "client_credentials",
    clientId: "synthetic-client",
    nidConfigured: true,
    nidMasked: "101•••••001",
    environment: "sandbox",
    host: "sandbox.example.test",
    configVersion: 7,
    credentialVersion: 3,
    secretConfigured: true,
    accessTokenConfigured: true,
    token: { source: "rotated", expiresAt: at(20), expired: false, scopes: ["facility:shahkar:get", "facility:finnotext-otp:post"], refreshTokenConfigured: true },
    refreshAvailable: true,
    clientCredentialsFallback: false,
    missingFields: [],
    secureStorageReady: true,
    services,
    serviceStatus,
    readiness,
    smsFrom: "00000000",
    templateId: "synthetic-template",
    smsConfigured: true,
    configured: true,
    credentialCheck: "yes",
    updatedAt: at(-3),
  };
}

const MARKET_STATES = ["Pending approval", "Pending approval", "Published", "Active", "Closed, allocated", "Closed, no winner"];
const OPPORTUNITIES = MARKET_STATES.map((state, i) => ({
  opportunityId: `00000000-0000-4000-8000-00000000050${i + 1}`,
  title: i === 1 ? null : `فرصت نمونه ${["یک", "دو", "سه", "چهار", "پنج", "شش"][i]} برای بازبینی طراحی`,
  state,
  mode: i % 2 ? "tender" : "auction",
  transactionCurrency: "IRR",
  startTime: at(24 * (i - 2)),
  endTime: at(24 * i),
  organizerPartyId: `00000000-0000-4000-8000-00000000060${i + 1}`,
  isRemainder: i === 3,
  submittedAt: at(-30 - i * 20),
}));

/** Published, never started, and its end time passed: the operator has to cancel it. */
const PAST_END = { ...OPPORTUNITIES[2], opportunityId: "00000000-0000-4000-8000-00000000050a", title: "فرصت نمونه که زمانش گذشته است", startTime: at(-72), endTime: at(-24), needsAction: "unactivated_past_end" };

/** One opportunity as the reviewer reads it: the first waits for a decision, the last was cancelled by the platform. */
const CANCELLED_ID = "00000000-0000-4000-8000-000000000509";
function opportunityDetail(id: string) {
  const cancelled = id === CANCELLED_ID;
  const item = cancelled ? { ...OPPORTUNITIES[2], opportunityId: id, title: "فرصت لغوشدهٔ نمونه", state: "Cancelled" } : [...OPPORTUNITIES, PAST_END].find((o) => o.opportunityId === id);
  if (!item) return null;
  const pending = item.state === "Pending approval";
  const attribute = (key: string, labelFa: string, value: unknown, rest: object = {}) => ({
    key, labelFa, labelEn: key, dataType: "decimal", unitLabel: null, required: true, options: null, visibility: "public", value, ...rest,
  });
  const step = (from: string | null, to: string, hours: number, reason: string | null = null) => ({ from, to, actorType: "operator", at: at(hours), reason });
  return {
    ...item,
    divisible: true, priceUnit: "ریال بر کیلوگرم", quantityUnit: "تن", quantityCap: "500", minimumQuantity: "50", quantityStep: "10",
    basePrice: "185000000", priceStep: "500000", maxPriceStep: null, priceWeight: "0.8", quantityWeight: "0.2", minAllocationQuantity: "50", minTotalAllocation: "100",
    maxWinnerCount: 3, fullCompletionRequired: false, withdrawalDeadline: at(12), ruleVersion: "synthetic-rules-1", parametersLockedAt: pending ? null : at(-24),
    publishedAt: pending ? null : at(-24), parentOpportunityId: null, boundConfigVersionId: "00000000-0000-4000-8000-000000000701",
    specification: {
      templateVersionNo: 1,
      category: { labelFa: "روغن پایهٔ نمونه", labelEn: "Sample base oil", path: [] },
      product: { nameFa: "روغن پایهٔ سبک", nameEn: "Light base oil", grade: "SYN-150", standardReference: "SYN-STD 100" },
      packaging: { labelFa: "بشکه", labelEn: "Drum" },
      deliveryBasis: { labelFa: "تحویل در محل فروشنده", labelEn: "Ex works", scope: "domestic" },
      attributes: [
        attribute("viscosity", "گرانروی", { min: "28", max: "32" }, { unitLabel: "cSt", dataType: "numeric_range" }),
        attribute("sulphur", "گوگرد", "0.03", { unitLabel: "% wt" }),
        attribute("producer_note", "یادداشت تولیدکننده", "نمونهٔ ساختگی", { dataType: "short_text", visibility: "organizer_and_admin" }),
      ],
      participantRequirements: [attribute("storage", "داشتن مخزن نگهداری", undefined, { dataType: "boolean" })],
      documentRequirements: [],
    },
    standardReference: "SYN-STD 100", producer: "تولیدکنندهٔ ساختگی", deliveryScope: "domestic", deliveryCountry: "ایران", deliveryProvince: "استان نمونه", deliveryCity: "شهر نمونه",
    deliveryLocation: "نشانی ساختگی، انبار شمارهٔ ۲", deliveryStart: "2027-01-20", deliveryEnd: "2027-02-10", partialDeliveryAllowed: true,
    inspectionRequirements: "بازرسی در مبدأ", qualityCertificates: null, goodsPaymentTerms: "نقدی، پس از بازرسی",
    history: [
      step(null, "Draft", -72), step("Draft", "Pending approval", -48),
      ...(pending ? [] : [step("Pending approval", "Published", -24)]),
      ...(cancelled ? [step("Published", "Published", -2, "activation_refused:end_time_passed"), step("Published", "Cancelled", -1)] : []),
    ],
    approvals: pending ? [] : [{ approver: "approver.synthetic", decision: "approved", reason: null, decidedAt: at(-24) }],
    cancellation: cancelled
      ? { by: "reviewer.synthetic", reason: "رقابت در زمان خود آغاز نشد.", at: at(-1), cause: "platform_failure", quotaRestoration: "restored", platformFailureRecorded: true }
      : null,
  };
}

function opportunityDocuments(opportunityId: string) {
  if (opportunityId !== OPPORTUNITIES[0].opportunityId) return [];
  const file = (n: number, title: string | null, scanStatus: string, reviewStatus: string, rest: object = {}) => ({
    documentId: `00000000-0000-4000-8000-00000000065${n}`, kind: "opportunity", requirementKey: null, title, contentType: "application/pdf", sizeBytes: 240_000 * n,
    filename: `synthetic-${n}.pdf`, scanStatus, reviewStatus, reviewReason: null, inherited: false, uploadedAt: at(-50), ownerPartyId: "00000000-0000-4000-8000-000000000601", ...rest,
  });
  return [
    file(1, "برگهٔ آنالیز نمونه", "clean", "pending", { requirementKey: "analysis" }),
    file(2, "تصویر بسته‌بندی", "clean", "approved"),
    file(3, null, "pending", "pending"),
    file(4, "مدرک شرکت‌کنندهٔ نمونه", "clean", "pending", { kind: "offer" }),
  ];
}

/** Active competitions as the monitoring read answers them: no participant data (D-192). */
const COMPETITIONS = OPPORTUNITIES.slice(1, 5).map((item, i) => ({
  opportunityId: item.opportunityId,
  title: item.title && `${item.title} با عنوانی بلند که باید در عرض موبایل بدون بریدگی یا سرریز نمایش داده شود`,
  mode: item.mode, transactionCurrency: "IRR", quantityUnit: "تن", quantityCap: "500",
  startTime: i === 3 ? at(-6) : item.startTime, endTime: i === 3 ? at(18) : item.endTime, status: ["ended", "scheduled", "open", "open"][i], activeOfferCount: [4, 0, 3, 2][i],
  ...(i === 3 ? { paused: true } : {}), // the others leave the field out, as a service without it does
}));

/** Results that nobody confirmed in time (D-323): invented, one in each state. */
const REVIEWS = (["in_review", "in_review", "extended", "establishment_pending", "established", "released"] as const).map((state, i) => {
  const organizerOnly = i === 0 || i === 3 || i === 4;
  const extended = i >= 2;
  const passed = i === 1;
  return {
    allocationId: `00000000-0000-4000-8000-0000000009e${i}`, opportunityId: OPPORTUNITIES[0].opportunityId, state, openingReason: organizerOnly ? "organizer_not_confirmed" : "both_not_confirmed",
    openedAt: at(passed ? -50 : -20), limitAt: at(passed ? -2 : 28), limitPassedAt: passed ? at(-2) : null, remainingSeconds: i >= 4 ? null : passed ? 0 : 28 * 3600,
    participantConfirmedAt: organizerOnly ? at(-30) : null, organizerConfirmedAt: i === 3 || i === 4 ? at(-1) : null, confirmDeadline: state === "extended" ? at(10) : null,
    extension: extended ? { extendedAt: at(-2), hours: 12, endsAt: at(10), operatorId: "00000000-0000-4000-8000-0000000000a1" } : null,
    establishedAt: state === "established" ? at(-1) : null, releasedAt: state === "released" ? at(-1) : null, releaseReason: state === "released" ? "response_deadline_expired" : null, serverTime: at(0),
  };
});
const reviewSteps = (item: (typeof REVIEWS)[number]) => [
  { step: "opened", actorId: "system", note: null, detail: { reason: item.openingReason, limit_at: item.limitAt }, recordedAt: item.openedAt },
  { step: "noted", actorId: "00000000-0000-4000-8000-0000000000a1", note: "یادداشت ساختگی برای دیدن چیدمان صفحه.", detail: null, recordedAt: at(-10) },
  ...(item.extension ? [{ step: "extended", actorId: item.extension.operatorId, note: "دلیل ساختگی برای دیدن چیدمان صفحه.", detail: { hours: 12, ends_at: item.extension.endsAt, previous_deadline: at(-20) }, recordedAt: at(-2) }] : []),
  ...(item.limitPassedAt ? [{ step: "limit_passed", actorId: "system", note: null, detail: { released: false }, recordedAt: item.limitPassedAt }] : []),
];

/** Invented settings, one approved draft and one that waits for approval. */
function configuration() {
  const setting = (key: string, category: string, labelFa: string, unit: string | null, documented: unknown) => ({
    key, category, type: "integer", unit, labelFa, labelEn: key, min: 0, consumers: ["opportunity-service"], decisions: ["D-158"], status: "approved", documented: { value: documented, source: "نمونه" },
  });
  const open = { open: "08:00", close: "20:00" };
  const week = { saturday: open, sunday: open, monday: open, tuesday: open, wednesday: open, thursday: open, friday: null };
  const draft = (n: number, settingKey: string, value: number, approved: boolean) => ({
    draftId: `00000000-0000-4000-8000-00000000090${n}`, settingKey, value, note: approved ? null : "یادداشت نمونه برای بازبینی طراحی", status: approved ? "approved" : "pending_approval",
    revision: 2, createdBy: "author.synthetic", authorIds: ["author.synthetic"], createdAt: at(-30), updatedAt: at(-6), baseVersionNo: 1, publishedConfigVersionId: null, approvalValid: approved,
    decision: approved ? { approverId: "approver.synthetic", decision: "approved", justification: null, decidedAt: at(-5), draftRevision: 2 } : null,
  });
  return {
    settings: [setting("publishing.daily_limit", "publishing", "سقف انتشار روزانه برای هر برگزارکننده", "count", 5), setting("policy.min_duration_minutes", "publishing", "حداقل مدت رقابت", "minutes", 240),
      setting("competition.synthetic_window", "competition", "بازهٔ نمونهٔ رقابت", "seconds", 60),
      { ...setting("competition.operating_hours_weekly", "competition", "ساعات کاری هفتگی رقابت", null, week), type: "weekly_hours", requires: ["policy.min_duration_minutes"] },
      { ...setting("fees.synthetic_rate", "fees", "نرخ نمونه که هنوز تصمیمی ندارد", "percent", 1), type: "decimal", status: "open", decisions: [], documented: undefined },
      { ...setting("fees.synthetic_tariff", "fees", "تعرفهٔ پله‌ای نمونه", null, [{ upTo: "1000000000", percent: "1.5" }, { upTo: "5000000000", percent: "1.2" }, { upTo: null, percent: "1" }]), type: "tariff_schedule" },
    ],
    current: { configVersionId: "00000000-0000-4000-8000-000000000912", versionNo: 2, publishedAt: at(-200), publishedBy: "reviewer.synthetic", entries: [{ settingKey: "publishing.daily_limit", value: 5 }, { settingKey: "publishing.platform_timezone", value: "Asia/Tehran" }] },
    consumers: [{ consumer: "opportunity-service", appliedVersionNo: 2, reportedAt: at(-1) }],
    drafts: [draft(1, "publishing.daily_limit", 7, true), draft(2, "policy.min_duration_minutes", 240, false)],
    actors: { "author.synthetic": "نویسندهٔ نمونه", "approver.synthetic": "تأییدکنندهٔ نمونه", "reviewer.synthetic": "بازبین نمونه" },
    me: { id: "reviewer.synthetic", permissions: ["config:view", "config:manage", "config:approve", "config:publish"] },
  };
}

const CATEGORY = "00000000-0000-4000-8000-000000000601";

/** An invented catalog: two categories, their products, and one published and one draft template. */
function catalog() {
  const category = (n: number, labelFa: string, labelEn: string, code: string, rest: object) => ({
    categoryId: `00000000-0000-4000-8000-00000000060${n}`, parentCategoryId: null, code, labelFa, labelEn, descriptionFa: null, descriptionEn: null, displayOrder: n * 10,
    active: true, rowVersion: "1", publishedTemplateVersion: null, draftTemplateVersion: null, ...rest,
  });
  const product = (n: number, nameFa: string, nameEn: string, grade: string | null, active: boolean) => ({
    productId: `00000000-0000-4000-8000-00000000061${n}`, categoryId: CATEGORY, nameFa, nameEn, grade, descriptionFa: null, descriptionEn: null,
    standardReference: grade ? "SYN-STD 100" : null, active, rowVersion: "1",
  });
  const entry = (code: string, labelFa: string, labelEn: string, extra: object, active = true) => ({ code, labelFa, labelEn, active, rowVersion: "1", ...extra });
  return {
    categories: [
      category(1, "روغن پایهٔ نمونه", "Sample base oil", "sample_base_oil", { publishedTemplateVersion: 1, draftTemplateVersion: 2 }),
      category(2, "قیر نمونه با نامی بلند که باید در عرض موبایل درست شکسته شود", "Sample bitumen", "sample_bitumen", { parentCategoryId: CATEGORY, active: false }),
    ],
    products: [product(1, "روغن پایهٔ سبک", "Light base oil", "SYN-150", true), product(2, "روغن پایهٔ سنگین", "Heavy base oil", "SYN-500", true), product(3, "روغن پایهٔ متفرقه", "Other base oil", null, false)],
    units: [entry("tonne", "تن", "Tonne", { kind: "quantity" }), entry("litre", "لیتر", "Litre", { kind: "quantity" }, false), entry("irr_kg", "ریال بر کیلوگرم", "IRR per kg", { kind: "price" })],
    packaging: [entry("drum", "بشکه", "Drum", {}), entry("bulk", "فله", "Bulk", {})],
    deliveryBases: [entry("exw", "تحویل در محل فروشنده", "Ex works", { scope: "domestic" }), entry("fob", "تحویل روی عرشه", "Free on board", { scope: "international" })],
  };
}

function categoryDetail(categoryId: string) {
  const all = catalog();
  const found = all.categories.find((c) => c.categoryId === categoryId);
  if (!found) return null;
  const attribute = (key: string, labelFa: string, labelEn: string, dataType: string, rest: object) => ({
    key, dataType, labelFa, labelEn, helpFa: null, helpEn: null, unitLabel: null, required: true, minValue: null, maxValue: null, maxLength: null, options: null, displayOrder: 0,
    applicability: "organizer_specification", visibility: "public", ...rest,
  });
  const template = (versionNo: number, status: string) => ({
    templateVersionId: `00000000-0000-4000-8000-00000000062${versionNo}`, categoryId, versionNo, status, quantityUnits: ["tonne"], priceUnits: ["irr_kg"], packagingCodes: [], rowVersion: "1",
    createdBy: "author.synthetic", createdAt: at(-90), publishedBy: status === "draft" ? null : "approver.synthetic", publishedAt: status === "draft" ? null : at(-72),
    attributes: [
      attribute("viscosity", "گرانروی", "Viscosity", "decimal", { unitLabel: "cSt", minValue: "28", maxValue: "32" }),
      attribute("producer_note", "یادداشت تولیدکننده", "Producer note", "short_text", { required: false, visibility: "organizer_and_admin" }),
    ],
    documentRequirements: [{ key: "analysis", labelFa: "برگهٔ آنالیز", labelEn: "Analysis sheet", helpFa: null, helpEn: null, party: "organizer", required: true, displayOrder: 0 }],
  });
  const owns = categoryId === CATEGORY;
  return { category: found, products: all.products.filter((p) => p.categoryId === categoryId), templates: owns ? [template(2, "draft"), template(1, "published")] : [] };
}

/** Two published versions, the second with the evidence behind its one change, and the audit entries around it. */
const CONFIG_ACTORS = { "author.synthetic": "نویسندهٔ نمونه", "approver.synthetic": "تأییدکنندهٔ نمونه", "reviewer.synthetic": "بازبین نمونه" };
const releasedSide = (n: number, side: "organizer" | "winning_participant", fee: string, disposition: string) => ({
  obligationId: `00000000-0000-4000-8000-00000000${side === "organizer" ? "09a" : "09b"}${n}`, liableSide: side,
  liablePartyId: `00000000-0000-4000-8000-00000000${side === "organizer" ? "09c" : "09d"}${n}`, feeAmountIrr: fee, recordedAt: at(-60), disposition,
});
const releasedCause = (n: number, cause: string, reason: string, evidenceReference: string | null) => ({
  causeId: `00000000-0000-4000-8000-0000000009e${n}`, cause, reason, evidenceReference, recordedAt: at(-20 + n), recordedBy: "reviewer.synthetic",
});
const released = (n: number, releaseReason: string, disposition: string, underEarlierRule: string | null, history: ReturnType<typeof releasedCause>[]) => ({
  allocationId: `00000000-0000-4000-8000-0000000009f${n}`, opportunityId: "00000000-0000-4000-8000-000000000503", releasedAt: at(-50 + n), releaseReason,
  cause: history[history.length - 1]?.cause ?? "undetermined", causeInForce: history[history.length - 1] ?? null, history, underEarlierRule,
  obligations: [releasedSide(n, "organizer", "1250000000", "no_fee_before_disclosure"), releasedSide(n, "winning_participant", "1250000000", disposition)],
});
const RELEASED = [
  released(1, "response_deadline_expired", "no_fee_before_disclosure", null, []),
  released(2, "response_deadline_expired", "no_fee_before_disclosure", "kept_payable", [
    releasedCause(1, "undetermined", "گزارش اختلال هنوز بررسی می‌شود (ساختگی).", null),
    releasedCause(2, "participant", "اختلالی در مهلت پاسخ ثبت نشده بود (ساختگی).", "REPORT-SYN-12"),
  ]),
  released(3, "response_deadline_expired", "closed_without_invoice", null, [releasedCause(3, "platform", "سامانه در مهلت پاسخ در دسترس نبود (ساختگی).", "INCIDENT-SYN-3")]),
  released(4, "declined_by_participant", "no_fee_before_disclosure", "held", []),
];

const configVersion = (versionNo: number, value: number, previous: number | null) => ({
  configVersionId: `00000000-0000-4000-8000-00000000091${versionNo}`, versionNo, publishedAt: at(-400 + versionNo * 100), publishedBy: "reviewer.synthetic", isCurrent: versionNo === 2,
  changedKeys: [{ settingKey: "publishing.daily_limit", previous, value }],
});
const CONFIG_VERSIONS = [configVersion(2, 5, 3), configVersion(1, 3, null)];
const configVersionDetail = (head: (typeof CONFIG_VERSIONS)[number]) => {
  const event = (action: string, actorId: string, hours: number, rest: object = {}) => ({ action, actorId, at: at(hours), revision: 1, ...rest });
  return {
    ...head,
    entries: head.changedKeys.map(({ settingKey, value }) => ({ settingKey, value })),
    approvalEvidence: [{
      settingKey: "publishing.daily_limit", draftId: "00000000-0000-4000-8000-000000000909", authorId: "author.synthetic", approverId: "approver.synthetic",
      contributorIds: ["author.synthetic"], draftRevision: 1, approvedAt: at(-202), publisherId: "reviewer.synthetic",
      history: [
        event("create", "author.synthetic", -210, { previous: head.changedKeys[0].previous, value: head.changedKeys[0].value }),
        event("submit", "author.synthetic", -209), event("approve", "approver.synthetic", -202), event("publish", "reviewer.synthetic", -200),
      ],
    }],
  };
};
const CONFIG_AUDIT = [
  { at: at(-200), actorId: "reviewer.synthetic", action: "publish", status: "success", target: null, detail: { versionNo: 2, changes: [{ settingKey: "publishing.daily_limit", value: 5 }] } },
  { at: at(-201), actorId: "author.synthetic", action: "publish.denied", status: "denied", target: null, detail: { reason: "PERMISSION_DENIED" } },
];

/** Receipts of payers: one invoice with a receipt in each state of the work, and one with a single new receipt. */
const receiptStep = (from: string, to: string, hours: number, note: string | null) => ({ from, to, actorId: "reviewer.synthetic", note, reviewedAt: at(hours) });
const receipt = (n: number, invoice: number, reviewStatus: string, hours: number, more: Record<string, unknown> = {}) => ({
  receiptId: `00000000-0000-4000-8000-000000000b1${n}`, invoiceId: `00000000-0000-4000-8000-000000000b0${invoice}`, transactionReference: `TRX-SYN-${n}`, reviewStatus, uploadedAt: at(hours),
  rejectionReason: null, uploaderPartyId: `00000000-0000-4000-8000-00000000010${invoice}`, contentType: "image/jpeg", sizeBytes: 412_300, sameReferenceCount: 0, reviews: [] as ReturnType<typeof receiptStep>[], ...more,
});
const SETTING_BY = { enteredBy: "reviewer.synthetic", enteredAt: at(-30) };
const ACCOUNT_TEXT = { versionNo: 2, text: "متن ساختگی برای نمایش\nبانک نمونه، حساب آزمایشی", testContent: true, ...SETTING_BY };
const REASON_TEXT = { versionNo: 4, fa: "تصویر رسید واضح نیست. عکس روشن‌تری بفرستید.", en: null, ...SETTING_BY };
const RECEIPTS = [
  receipt(1, 1, "rejected", -72, { rejectionReason: "unreadable", reviews: [receiptStep("uploaded", "under_review", -70, null), receiptStep("under_review", "rejected", -69, "شمارهٔ تراکنش در تصویر دیده نمی‌شود (ساختگی).")] }),
  receipt(2, 1, "under_review", -48, { sameReferenceCount: 1, reviews: [receiptStep("uploaded", "under_review", -20, null)] }),
  receipt(3, 2, "uploaded", -30, { contentType: "application/pdf", sizeBytes: 1_870_000 }),
  receipt(4, 3, "uploaded", -6, { transactionReference: null }),
  receipt(5, 4, "accepted_for_confirmation", -90, { reviews: [receiptStep("uploaded", "under_review", -88, null), receiptStep("under_review", "accepted_for_confirmation", -87, "مبلغ با گردش حساب نمونه یکی بود (ساختگی).")] }),
];

const ROUTES: Array<[string, RegExp, (m: RegExpMatchArray, req: NextApiRequest) => [number, unknown]]> = [
  ["GET", /^health$/, () => [200, { ok: true }]],
  [
    "POST",
    /^audit\/search$/,
    (_m, req) => {
      const q = String(req.body?.q || "");
      const status = String(req.body?.status || "");
      const from = Number(req.body?.cursor || 0);
      const items = AUDIT.map(([action, result, actor, target], i) => ({
        id: `00000000-0000-4000-8000-0000000009${String(i).padStart(2, "0")}`, at: at(-i * 3), action, status: result, target,
        actorId: actor.length === 2 ? `00000000-0000-4000-8000-0000000000${actor}` : actor,
      })).filter((r) => (!status || r.status === status) && (!q || [r.target, r.actorId, AUDIT_ACTORS[r.actorId]].includes(q)));
      return [200, { items: items.slice(from, from + 10), nextCursor: items.length > from + 10 ? String(from + 10) : null, actors: AUDIT_ACTORS }];
    },
  ],
  ["GET", /^config\/overview$/, () => [200, configuration()]],
  ["GET", /^communications\/service\/incidents$/, () => [200, []]],
  ["GET", /^config\/versions$/, () => [200, { items: CONFIG_VERSIONS, actors: CONFIG_ACTORS }]],
  [
    "GET",
    /^config\/versions\/(\d+)$/,
    (m) => {
      const head = CONFIG_VERSIONS.find((v) => String(v.versionNo) === m[1]);
      return head ? [200, { version: configVersionDetail(head), actors: CONFIG_ACTORS }] : [404, { code: "NOT_FOUND" }];
    },
  ],
  ["GET", /^config\/audit$/, () => [200, { entries: CONFIG_AUDIT, actors: CONFIG_ACTORS }]],
  [
    "GET",
    /^auth\/me$/,
    (_m, req) => {
      // The two setup pages open only for an account that still has that step to do.
      const step = /^synthetic-(setup_password|setup_totp)$/.exec(req.cookies.hamsu_admin_session ?? "")?.[1];
      return step
        ? [200, { username: "reviewer.synthetic", state: step, setupComplete: false, permissions: [] }]
        : [200, { username: "reviewer.synthetic", state: "active", setupComplete: true, permissions: PERMISSIONS, isSuperAdmin: true }];
    },
  ],
  ["POST", /^auth\/setup\/totp\/start$/, () => [200, { secret: "SAMPLE KEY FOR REVIEW ONLY", otpauthUrl: "otpauth://totp/Sample:review?secret=SAMPLEONLY&issuer=Sample" }]],
  ["POST", /^auth\/logout$/, () => [200, { ok: true }]],
  ["GET", /^identity\/parties\/users$/, (_m, req) => [200, partyPage(USERS, req, (row, q) => [row.displayName ?? "", row.emailMasked].some((text) => text.startsWith(q)), {
    accountCategory: (row) => row.accountCategory, status: (row) => row.status, kycCaseStatus: (row) => row.kycCaseStatus,
    registrationLifecycle: (row) => row.registrationLifecycle, emailVerified: (row) => String(row.emailVerified),
  })]],
  ["GET", /^identity\/parties\/organizations$/, (_m, req) => [200, partyPage(ORGS, req, (row, q) => row.legalName.startsWith(q) || row.registrationNumber === q, {
    status: (row) => row.status, kybStatus: (row) => row.kybStatus, isForeign: (row) => String(row.isForeign),
  })]],
  [
    "GET",
    /^identity\/parties\/users\/([^/]+)$/,
    (m) => {
      const u = USERS.find((x) => x.userAccountId === m[1]) ?? USERS[0];
      return [200, {
        ...u,
        email: u.emailMasked,
        nationalIdMasked: "000•••••01",
        passport: null,
        termsAcceptance: { termsVersion: "1.0", privacyVersion: "1.0" },
        mobile: { e164Masked: "+98912***0000", ownershipMatchStatus: "matched", accessVerified: true },
        organizationOperator: u.accountCategory === "legal_entity_operator" ? { recorded: true, organizationId: ORGS[0].organizationId } : { recorded: false },
        verificationCases: u.kycCaseStatus === "no_case" ? [] : [{ verificationCaseId: QUEUE[0].verificationCaseId, caseKind: "iranian_individual_kyc", status: u.kycCaseStatus, updatedAt: at(-6) }],
        verificationChecks: u.kycCaseStatus === "no_case" ? [] : [{ verificationCaseId: QUEUE[0].verificationCaseId, checkPurpose: "national_id_mobile_ownership", result: "passed", recordedAt: at(-26) }],
        memberships: [],
        ceoRelationships: [],
        deactivatedAt: null,
        deactivationReason: null,
        auditHistory: auditHistory(),
      }];
    },
  ],
  [
    "GET",
    /^identity\/parties\/organizations\/([^/]+)$/,
    (m) => {
      const o = ORGS.find((x) => x.organizationId === m[1]) ?? ORGS[0];
      return [200, {
        ...o,
        registeringOperator: { recorded: true, userAccountId: USERS[2].userAccountId, emailMasked: "o***3@example.test", accountCategory: "legal_entity_operator" },
        // Same shape as parties-directory.ts getOrganizationDetail.
        memberships: [{ membershipId: "00000000-0000-4000-8000-000000000501", userAccountId: USERS[2].userAccountId, status: "active" }],
        ceoRelationships: [{ organizationCeoLinkId: "00000000-0000-4000-8000-000000000601", ceoUserAccountId: null, relationshipStatus: "pending" }],
        representativeAuthorities: [{ representativeAuthorityId: "00000000-0000-4000-8000-000000000701", userAccountId: USERS[2].userAccountId, status: "pending", isActiveV1: false, signingAuthorityStatus: "pending" }],
        boardMembers: { available: false, reason: "No approved durable board-member source exists" },
        authorizedSignatories: { available: false, reason: "No approved durable signatory source exists" },
        verificationCases: [{ verificationCaseId: QUEUE[1].verificationCaseId, caseKind: "company_kyb", status: "under_review", partyType: "organization", updatedAt: at(-20) }],
        verificationChecks: [{ verificationCaseId: QUEUE[1].verificationCaseId, checkPurpose: "company_registration", result: "passed", recordedAt: at(-49) }],
        verificationDecisionHistory: { available: false, reason: "Verification-decision history visibility is unresolved" },
        auditHistory: auditHistory(),
      }];
    },
  ],
  [
    "GET",
    /^identity\/kyc\/queues$/,
    (_m, req) => {
      const kind = typeof req.query.kind === "string" ? req.query.kind : "";
      const status = typeof req.query.status === "string" ? req.query.status : "";
      // The real list starts with the case that was changed longest ago.
      const items = QUEUE.filter((q) => (!kind || q.caseKind === kind) && (status ? q.status === status : q.status !== "approved")).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
        .map((q) => ({ ...q, awaitingSecondApproval: q.caseKind === "company_kyb" && q.status === "under_review" }));
      const counts = Object.fromEntries(["iranian_individual_kyc", "company_kyb", "ceo_kyc", "authority"].map((k) => [k, QUEUE.filter((q) => q.caseKind === k && q.status !== "approved").length]));
      return [200, { items, total: items.length, counts }];
    },
  ],
  // One known process with its history, and one that this version of the panel has no name for.
  ["GET", /^identity\/kyc\/approval-mode$/, () => [200, { modes: [
    { process: "company_approval", approvers: 1, isDefault: false, history: [
      { approvers: 1, reason: "بازگشت به تأیید تک‌نفره پس از پایان بررسی نمونه", changedBy: "00000000-0000-4000-8000-0000000000a1", changedAt: at(-2) },
      { approvers: 2, reason: "بررسی نمونه", changedBy: "00000000-0000-4000-8000-0000000000a1", changedAt: at(-90) },
    ] },
    { process: "synthetic_process", approvers: 2, isDefault: true, history: [] },
  ] }]],
  ["POST", /^identity\/kyc\/approval-mode$/, (_m, req) => [200, { process: req.body?.process, approvers: req.body?.approvers }]],
  ["GET", /^privacy-requests$/, (_m, req) => {
    const closed = req.query.state === "closed";
    const requests = PRIVACY_REQUESTS.filter((entry) => (entry.status === "answered" || entry.status === "declined") === closed);
    return [200, { total: requests.length, requests }];
  }],
  ["GET", /^privacy-requests\/([0-9a-f-]+)$/, (m) => {
    const found = privacyDetail(m[1]);
    return found ? [200, found] : [404, { code: "PRIVACY_REQUEST_NOT_FOUND" }];
  }],
  ["GET", /^identity\/test-accounts$/, () => [200, { open: true, maxDays: 30, entries: TEST_ACCOUNTS }]],
  ["GET", /^identity\/identity-tests$/, () => [200, { open: true, maxHours: 24, steps: ["mobile_match", "identity_video", "identity_inquiry"], entries: IDENTITY_TESTS }]],
  ["GET", /^marketplace\/dead-letters$/, (_m, req) => [200, { queue: "synthetic.dlq", readAt: at(0), letters: req.query.service === "competition" ? COMPETITION_LETTERS : DEAD_LETTERS }]],
  ["GET", /^marketplace\/dead-letters\/commands$/, (_m, req) => [200, { open: true, commands: req.query.service === "competition" ? [] : REPLAYS }]],
  ["GET", /^identity\/evidence-policies$/, () => [200, { ...EVIDENCE_RIGHTS, newest: 3, inForce: 2, versions: EVIDENCE_VERSIONS }]],
  ["GET", /^identity\/evidence-policies\/(\d+)$/, (m) => {
    const found = EVIDENCE_VERSIONS.find((entry) => String(entry.version) === m[1]);
    return found ? [200, { ...EVIDENCE_RIGHTS, ...found, rules: EVIDENCE_RULES.slice(0, found.ruleCount) }] : [404, { code: "EVIDENCE_POLICY_NOT_FOUND" }];
  }],
  ["GET", /^category-corrections$/, (_m, req) => {
    const requests = CATEGORY_REQUESTS.filter((entry) => (entry.status === "approved") === (req.query.state === "closed"));
    return [200, { total: requests.length, requests }];
  }],
  ["GET", /^category-corrections\/([0-9a-f-]+)$/, (m) => {
    const found = categoryRequestDetail(m[1]);
    return found ? [200, found] : [404, { code: "CATEGORY_REQUEST_NOT_FOUND" }];
  }],
  ["GET", /^legal-documents$/, () => [200, LEGAL_LIST]],
  ["GET", /^legal-documents\/drafts\/([0-9a-f-]+)$/, (m, req) => [200, legalDraft(m[1], req.query.revision as string | undefined)]],
  ["GET", /^legal-documents\/text$/, (_m, req) => [200, { kind: req.query.kind, version: req.query.version, content: ["terms", "privacy"].includes(String(req.query.kind)) ? LEGAL_SECTIONS : { ...LEGAL_CONSENT, textEn: "Invented text for the layout." } }]],
  ["GET", /^legal-documents\/versions$/, (_m, req) => {
    const found = LEGAL_LIST.documents.find((entry) => entry.kind === req.query.kind);
    const newest = Number((found?.next ?? found?.current)?.version ?? 0);
    return [200, { kind: req.query.kind, versions: Array.from({ length: newest }, (_, i) => newest - i).map((n) => ({
      version: String(n), validFrom: found?.next?.version === String(n) ? found.next.validFrom : n === 1 ? "2026-11-01" : "2026-12-01", started: found?.next?.version !== String(n),
      requiresAcceptance: n !== 2, publishedBy: "00000000-0000-4000-8000-0000000000a1", publishedAt: at(-24 * 30 * (newest - n) - 48), privacyVersion: null, acceptedBy: n === 1 ? 1204 : 0, draftId: null,
    })) }];
  }],
  ["GET", /^legal-documents\/acceptance-report$/, () => [200, { texts: [
    { kind: "privacy", version: "2", accounts: 1310, accepted: 1204, waiting: 106 }, { kind: "terms", version: "1", accounts: 1310, accepted: 1290, waiting: 20 },
  ] }]],
  ["GET", /^identity\/kyc\/cases\/([^/]+)$/, (m) => [200, caseDetail(m[1])]],
  ["POST", /^identity\/kyc\/cases\/([^/]+)\/[a-z-]+$/, (m) => [200, caseDetail(m[1])]],
  ["GET", /^system\/finnotech$/, () => [200, finnotech()]],
  [
    "GET",
    /^system\/malware-scanner$/,
    () => [200, {
      checkedAt: at(0), accepting: true, oldestWaitingAt: at(-3),
      scanner: { condition: "outdated", engine: "1.5.5", signatureVersion: 27800, signaturesAt: at(-80), maxSignatureAgeHours: 72 },
      files: { pending: 3, failed: 2, clean: 184, infected: 1 },
    }],
  ],
  [
    "GET",
    /^system\/finnotech\/history$/,
    () => [200, {
      versions: [2, 1].map((version) => ({
        version, createdAt: at(-60 * (3 - version)), operation: version === 1 ? "create" : "update", actorId: "00000000-0000-4000-8000-0000000abc12", restoredFrom: null,
        authMode: "client_credentials", environment: "sandbox", changedFields: version === 1 ? ["environment", "clientId", "clientSecret"] : ["services"], servicesEnabled: 2, available: true, current: version === 2,
      })),
      audit: [
        { at: at(-60), actorId: "00000000-0000-4000-8000-0000000abc12", action: "admin.finnotech.update", status: "success", reason: null },
        { at: at(-61), actorId: "00000000-0000-4000-8000-0000000abc12", action: "admin.finnotech.credential", status: "failure", reason: "FINNOTECH_TOKEN_REJECTED" },
      ],
      auditMessage: null,
    }],
  ],
  ["PUT", /^system\/finnotech$/, () => [200, finnotech()]],
  [
    "POST",
    /^system\/finnotech\/check$/,
    // The company information service is the one that fails here, so that both banners can be seen.
    (_m, req) =>
      req.body?.scope === "kyb:company-info:get"
        ? [200, { credentialCheck: "failed", scopeEntitled: "unknown", scopes: [], proves: null, message: "فینوتک درخواست توکن را نپذیرفت (مصنوعی). وضعیت HTTP: 400. کد خطای فینوتک: SYNTHETIC_CODE", recorded: true }]
        : [200, { credentialCheck: "succeeded", scopeEntitled: true, proves: "نقطهٔ توکن با وضعیت DONE پاسخ داد (مصنوعی).", message: null }],
  ],
  ["POST", /^system\/finnotech\/token$/, () => [200, { present: true, source: "rotated", expiresAt: at(20), expired: false, scopes: ["facility:shahkar:get"], message: "توکن نمونه معتبر است (مصنوعی)." }]],
  [
    "GET",
    /^system\/finnotech\/history$/,
    () => [200, {
      versions: [7, 6, 5].map((v, i) => ({ version: v, createdAt: at(-3 - i * 48), operation: i === 1 ? "rollback" : "update", actorId: "reviewer.synthetic", restoredFrom: i === 1 ? 4 : null, authMode: "client_credentials", environment: "sandbox", changedFields: i === 0 ? ["services.visualKyc"] : ["environment"], servicesEnabled: 6, available: true, current: i === 0 })),
      audit: [{ at: at(-3), actorId: "reviewer.synthetic", action: "finnotech.update", status: "succeeded", reason: null }],
      auditMessage: null,
    }],
  ],
  ["POST", /^system\/finnotech\/rollback$/, () => [200, finnotech()]],
  ["GET", /^communications\/smtp$/, () => [200, { host: "smtp.example.test", port: 587, user: "mailer@example.test", from: "no-reply@example.test", passwordConfigured: true, secureStorageReady: true }]],
  ["PUT", /^communications\/smtp$/, () => [200, { ok: true }]],
  ["POST", /^communications\/smtp\/test$/, () => [200, { ok: true }]],
  [
    "GET",
    /^communications\/registration-email-delivery$/,
    () => [200, {
      items: [
        { attemptId: "a1", recipientEmail: "u***2@example.test", attemptedAt: at(-1), status: "smtp_accepted", errorCode: null, errorDetail: null },
        { attemptId: "a2", recipientEmail: "f***4@example.test", attemptedAt: at(-5), status: "smtp_send_failed", errorCode: "ETIMEDOUT", errorDetail: "Synthetic timeout" },
        { attemptId: "a3", recipientEmail: "u***5@example.test", attemptedAt: at(-30), status: "smtp_accepted", errorCode: null, errorDetail: null },
      ],
      total: 3,
    }],
  ],
  [
    "GET",
    /^rbac\/grants$/,
    () => [200, {
      grantableKeys: PERMISSIONS,
      grants: [
        { grantId: "g1", granteeKeycloakUserId: "reviewer-two", permissionKey: "kyc:queue:view", grantedByKeycloakUserId: "reviewer.synthetic", grantedAt: at(-100) },
        { grantId: "g2", granteeKeycloakUserId: "reviewer-two", permissionKey: "kyc:preliminary:review", grantedByKeycloakUserId: "reviewer.synthetic", grantedAt: at(-100) },
      ],
    }],
  ],
  [
    "GET",
    /^support\/tickets$/,
    () => [200, {
      tickets: [
        { support_ticket_id: "00000000-0000-4000-8000-000000000401", ticket_type: "duplicate_identifier_conflict", status: "open", user_account_id: USERS[1].userAccountId, summary: "شماره همراه با کد ملی دیگری ثبت شده است (مصنوعی)." },
        { support_ticket_id: "00000000-0000-4000-8000-000000000402", ticket_type: "foreign_verification", status: "under_review", user_account_id: USERS[3].userAccountId, summary: "بررسی گذرنامه کاربر غیرایرانی (مصنوعی)." },
      ],
    }],
  ],
  ["GET", /^finance\/receipts$/, (_m, req) => [200, { items: RECEIPTS.filter((r) => r.reviewStatus === req.query.reviewStatus), nextAfter: null }]],
  ["GET", /^finance\/invoices\/([0-9a-f-]+)\/receipts$/, (m) => [200, { invoiceId: m[1], receipts: RECEIPTS.filter((r) => r.invoiceId === m[1]) }]],
  ["GET", /^finance\/invoices\/([0-9a-f-]+)\/payment-state$/, (m) => [200, {
    invoiceId: m[1], invoice: { number: "INV-1405-000007", status: "debt_posted", amount: "186000000", currency: "IRR", syntheticTest: true, dueAt: at(30) },
    confirmations: [{ position: 1, paidAt: at(-60), confirmedAt: at(-58), amount: "186000000", currency: "IRR", eventPublished: true, withdrawnAt: at(-40), withdrawalEventPublished: true }],
    confirmationInForce: false, state: "consistent",
  }]],
  ["GET", /^finance\/invoice-issuance$/, () => [200, {
    state: { enabled: false, changedAt: at(-20), changedBy: "reviewer.synthetic" }, enableAvailable: true, testInvoicesOnly: true,
    history: [[2, false, -20], [1, true, -44]].map(([n, enabled, hours]) => ({ changeId: `00000000-0000-4000-8000-000000000c0${n}`, enabled: Boolean(enabled), previousEnabled: !enabled, actorId: "reviewer.synthetic", changedAt: at(Number(hours)) })),
  }]],
  ["GET", /^finance\/fee-account-text$/, () => [200, { inForce: ACCOUNT_TEXT, versions: [ACCOUNT_TEXT, { ...ACCOUNT_TEXT, versionNo: 1, text: null }], testContentOnly: true }]],
  ["GET", /^finance\/rejection-reason-texts$/, () => [200, {
    items: ["unreadable", "wrong_invoice", "amount_mismatch", "payment_not_found", "duplicate", "other"].map((code) => (code === "unreadable" ? { code, inForce: REASON_TEXT, versions: [REASON_TEXT] } : { code, inForce: null, versions: [] })),
  }]],
  ["GET", /^finance\/released-allocations$/, (_m, req) => [200, {
    items: req.query.earlierRuleOnly ? RELEASED.filter((r) => r.underEarlierRule) : RELEASED,
    nextAfter: null,
  }]],
  ["POST", /^finance\/released-allocations\/[0-9a-f-]+\/cause$/, () => [200, {}]],
  // Marketplace pages: this reviewer may look, and may open the cancel form.
  ["GET", /^marketplace\/capabilities$/, () => [200, { commands: { "opportunity.review": { keyApproved: true, granted: true }, "opportunity.cancel": { keyApproved: true, granted: true }, "opportunity.approve": { keyApproved: true, granted: true }, "opportunity.reject": { keyApproved: true, granted: true }, "document.review": { keyApproved: true, granted: true }, "competition.view": { keyApproved: true, granted: true }, "result_confirmation.view": { keyApproved: true, granted: true }, "result_confirmation.review": { keyApproved: true, granted: true }, "result_confirmation.extend": { keyApproved: true, granted: true }, "catalog.read": { keyApproved: true, granted: true }, "catalog.manage": { keyApproved: true, granted: true } } }]],
  ["GET", /^marketplace\/documents$/, (_m, req) => [200, { items: opportunityDocuments(String(req.query.opportunityId ?? "")) }]],
  ["GET", /^marketplace\/catalog$/, () => [200, catalog()]],
  [
    "GET",
    /^marketplace\/catalog\/products\/duplicates$/,
    () => {
      const [first, second, third] = catalog().products;
      return [200, { groups: [
        { categoryId: CATEGORY, products: [first, { ...first, productId: "00000000-0000-4000-8000-00000000061a", nameFa: "روغن پایه‌ی سبک", active: false }] },
        { categoryId: CATEGORY, products: [third, { ...third, productId: "10000000-0000-4000-8000-00000000061b", nameFa: `${second.nameFa} با نامی بلند که باید در عرض موبایل درست شکسته شود`, active: true }] },
      ] }];
    },
  ],
  [
    "GET",
    /^marketplace\/catalog\/audit$/,
    () => [200, { items: [{ auditId: "00000000-0000-4000-8000-000000000631", entityType: "category", entityId: CATEGORY, action: "created", operatorId: "author.synthetic", before: null, after: { code: "sample_base_oil" }, at: at(-96) }] }],
  ],
  [
    "GET",
    /^marketplace\/catalog\/categories\/([0-9a-f-]+)$/,
    (m) => {
      const found = categoryDetail(m[1]);
      return found ? [200, found] : [404, { code: "NOT_FOUND" }];
    },
  ],
  [
    "GET",
    /^marketplace\/opportunities$/,
    (_m, req) => [200, { items: req.query.attention ? [PAST_END] : [...OPPORTUNITIES, PAST_END].filter((o) => !req.query.state || o.state === req.query.state), nextCursor: null }],
  ],
  [
    "GET",
    /^marketplace\/opportunities\/([0-9a-f-]+)$/,
    (m) => {
      const found = opportunityDetail(m[1]);
      return found ? [200, found] : [404, { code: "NOT_FOUND" }];
    },
  ],
  ["GET", /^marketplace\/result-confirmations$/, (_m, req) => [200, { serverTime: at(0), cases: REVIEWS.filter((item) => req.query.includeClosed === "true" || (item.state !== "established" && item.state !== "released")) }]],
  ["GET", /^marketplace\/result-confirmations\/([0-9a-f-]+)$/, (m) => {
    const item = REVIEWS.find((entry) => entry.allocationId === m[1]);
    return item ? [200, { ...item, steps: reviewSteps(item) }] : [404, { code: "NOT_FOUND" }];
  }],
  ["GET", /^marketplace\/competitions$/, () => [200, { items: COMPETITIONS, nextCursor: null }]],
  [
    "GET",
    /^marketplace\/competitions\/([0-9a-f-]+)$/,
    (m) => {
      const item = COMPETITIONS.find((o) => o.opportunityId === m[1]);
      return item ? [200, { ...item, priceUnit: "IRR", basePrice: "185000000", acceptsOffers: item.status === "open" && !("paused" in item), serverTime: at(0) }] : [404, { code: "NOT_FOUND" }];
    },
  ],
];

/**
 * Lets a reviewer open the authenticated pages from a browser without the multi-step sign-in.
 * The cookie value is a fixed placeholder that only this synthetic route set answers; the real
 * Admin app never accepts it because review builds are never deployed. It sits under `auth/`
 * because the Admin middleware lets only `/api/auth/*` through without a session.
 */
const REVIEW_SESSION_COOKIE = "hamsu_admin_session=synthetic-review; Path=/; HttpOnly; SameSite=Strict";

export default function syntheticApi(req: NextApiRequest, res: NextApiResponse) {
  const parts = req.query.path;
  const path = Array.isArray(parts) ? parts.join("/") : String(parts || "");
  if (req.method === "GET" && path === "auth/review-enter") {
    res.setHeader("Set-Cookie", REVIEW_SESSION_COOKIE);
    res.setHeader("Cache-Control", "no-store");
    res.redirect(302, "/");
    return;
  }
  for (const [method, pattern, answer] of ROUTES) {
    const match = path.match(pattern);
    if (match && req.method === method) {
      const [status, body] = answer(match, req);
      res.setHeader("Cache-Control", "no-store");
      res.status(status).json(body);
      return;
    }
  }
  res.status(404).json({ code: "NOT_FOUND", message: "Not part of the synthetic review" });
}
