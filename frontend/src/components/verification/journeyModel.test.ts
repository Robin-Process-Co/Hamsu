import assert from "node:assert/strict";
import test from "node:test";
import type { SessionMeResponse } from "@/lib/auth/api";
import { buildJourney, foreignDetailsOpen, formatCount, stepTone } from "./journeyModel";

type Case = SessionMeResponse["verificationCases"][number];
const at = "2026-12-21T08:00:00.000Z";
const kase = (caseKind: string, status: string, correctionReason: string | null = null): Case => ({
  caseKind,
  status,
  correctionReason,
  updatedAt: at,
});

const ALL_READY = { shahkar: true, smsOtp: true, visualKyc: true, corporateKyb: true };

function me(overrides: Partial<SessionMeResponse> = {}): SessionMeResponse {
  return {
    userAccountId: "synthetic-1",
    email: "synthetic@example.test",
    accountCategory: "iranian_individual",
    registrationLifecycle: "active_restricted",
    emailVerified: true,
    passwordSet: true,
    limitedDashboard: true,
    verificationRequired: true,
    participationBlocked: true,
    mobile: {
      recorded: true,
      e164Masked: "+989***01",
      ownershipMatchStatus: "not_checked",
      accessVerified: false,
      manuallyVerified: false,
      smsDeliverySupported: null,
      usableForRecovery: false,
    },
    verificationCases: [],
    visualKyc: "not_submitted",
    passportRecorded: false,
    nextSteps: [],
    providers: ALL_READY,
    companyIdentifiersRecorded: false,
    ...overrides,
  };
}

const mobile = (patch: Partial<SessionMeResponse["mobile"]>) => ({ ...me().mobile, ...patch });
const states = (m: SessionMeResponse) => Object.fromEntries(buildJourney(m).steps.map((s) => [s.id, s.state]));

test("a new Iranian applicant starts at mobile ownership with factual step counts", () => {
  const journey = buildJourney(me());
  assert.deepEqual(journey.steps.map((s) => s.id), ["registration", "ownership", "possession", "visual", "review"]);
  assert.equal(journey.status, "action_available");
  assert.equal(journey.currentStepId, "ownership");
  assert.equal(journey.primaryAction, "start");
  assert.equal(journey.completedCount, 1);
  assert.equal(journey.totalCount, 5);
});

test("completed steps are kept and the action becomes continue", () => {
  const journey = buildJourney(me({ mobile: mobile({ ownershipMatchStatus: "matched" }), verificationCases: [kase("iranian_individual_kyc", "in_progress")] }));
  assert.equal(journey.currentStepId, "possession");
  assert.equal(journey.primaryAction, "continue");
  assert.equal(journey.status, "action_available", "in_progress is not submitted for review");
});

test("a disabled provider is temporarily unavailable, never a rejection", () => {
  const journey = buildJourney(me({ providers: { ...ALL_READY, shahkar: false } }));
  assert.equal(states(me({ providers: { ...ALL_READY, shahkar: false } })).ownership, "provider_unavailable");
  assert.equal(journey.status, "temporarily_unavailable");
  assert.equal(journey.primaryAction, null);
  assert.notEqual(stepTone("provider_unavailable"), "error");
});

test("an unclear ownership result and a failed visual attempt offer a retry", () => {
  assert.equal(buildJourney(me({ mobile: mobile({ ownershipMatchStatus: "indeterminate" }) })).primaryAction, "retry");
  const visual = buildJourney(
    me({
      mobile: mobile({ ownershipMatchStatus: "matched", accessVerified: true }),
      visualKyc: "temporarily_unavailable",
      verificationCases: [kase("iranian_individual_kyc", "in_progress")],
    }),
  );
  assert.equal(visual.currentStepId, "visual");
  assert.equal(visual.steps.find((s) => s.id === "visual")?.state, "technical_failure");
  assert.equal(visual.primaryAction, "retry");
});

test("a mismatched or missing mobile needs support instead of an online action", () => {
  for (const m of [me({ mobile: mobile({ ownershipMatchStatus: "mismatched" }) }), me({ mobile: mobile({ recorded: false, e164Masked: null, ownershipMatchStatus: "not_recorded" }) })]) {
    const journey = buildJourney(m);
    assert.equal(journey.status, "needs_support");
    assert.equal(journey.primaryAction, null);
  }
});

test("a case under review asks for nothing and offers no resubmission", () => {
  const journey = buildJourney(
    me({
      mobile: mobile({ ownershipMatchStatus: "matched", accessVerified: true }),
      visualKyc: "submitted",
      verificationCases: [kase("iranian_individual_kyc", "under_review")],
    }),
  );
  assert.equal(journey.status, "awaiting_review");
  assert.equal(journey.primaryAction, null);
  assert.equal(journey.steps.some((s) => s.actionable), false);
  assert.equal(journey.currentStepId, "review");
});

test("a correction request reopens the submission step with the reviewer note", () => {
  const journey = buildJourney(
    me({
      mobile: mobile({ ownershipMatchStatus: "matched", accessVerified: true }),
      visualKyc: "submitted",
      verificationCases: [kase("iranian_individual_kyc", "correction_required", "Video too dark")],
    }),
  );
  assert.equal(journey.status, "correction_required");
  assert.equal(journey.currentStepId, "visual");
  assert.equal(journey.primaryAction, "correct");
  assert.equal(journey.steps.find((s) => s.id === "visual")?.correctionReason, "Video too dark");
});

test("approval and rejection are final and never offer completion", () => {
  const base = { mobile: mobile({ ownershipMatchStatus: "matched", accessVerified: true }), visualKyc: "submitted" as const };
  const approved = buildJourney(me({ ...base, verificationCases: [kase("iranian_individual_kyc", "approved")] }));
  assert.equal(approved.status, "approved");
  assert.equal(approved.primaryAction, null);
  assert.equal(approved.completedCount, approved.totalCount);
  const rejected = buildJourney(me({ ...base, verificationCases: [kase("iranian_individual_kyc", "rejected")] }));
  assert.equal(rejected.status, "rejected");
  assert.equal(rejected.primaryAction, null);
});

test("approval does not change the server's participation block", () => {
  const m = me({ verificationCases: [kase("iranian_individual_kyc", "approved")] });
  buildJourney(m);
  assert.equal(m.participationBlocked, true);
});

test("legal entity: a pending case does not hide a correction on another case", () => {
  const journey = buildJourney(
    me({
      accountCategory: "legal_entity_operator",
      companyIdentifiersRecorded: true,
      verificationCases: [kase("company_kyb", "correction_required", "Registry mismatch"), kase("ceo_kyc", "under_review"), kase("authority", "under_review")],
    }),
  );
  assert.deepEqual(journey.steps.map((s) => s.id), ["registration", "company", "ceo", "authority", "ownership", "possession", "visual"]);
  assert.equal(journey.status, "correction_required");
  assert.equal(journey.currentStepId, "company");
  assert.equal(journey.steps.find((s) => s.id === "ceo")?.state, "awaiting_review");
});

test("legal entity: an unfinished provider check is a retry, an unready service is unavailable", () => {
  const retry = buildJourney(
    me({
      accountCategory: "legal_entity_operator",
      companyIdentifiersRecorded: true,
      verificationCases: [kase("company_kyb", "in_progress"), kase("ceo_kyc", "under_review"), kase("authority", "under_review")],
    }),
  );
  assert.equal(retry.steps.find((s) => s.id === "company")?.state, "technical_failure");
  assert.equal(retry.primaryAction, "retry");
  const off = buildJourney(me({ accountCategory: "legal_entity_operator", providers: { ...ALL_READY, corporateKyb: false } }));
  assert.equal(off.status, "temporarily_unavailable");
  const done = buildJourney(
    me({ accountCategory: "legal_entity_operator", verificationCases: ["company_kyb", "ceo_kyc", "authority"].map((k) => kase(k, "approved")) }),
  );
  assert.equal(done.status, "approved");
});

test("legal entity: the person named as CEO proves their identity after the company submission", () => {
  const company = (patch: Partial<SessionMeResponse>, ceo = "in_progress") =>
    me({
      accountCategory: "legal_entity_operator",
      companyIdentifiersRecorded: true,
      mobile: mobile({ recorded: false, ownershipMatchStatus: "not_recorded" }),
      representative: { boardListingFinished: true, identityEvidenceRecorded: false },
      verificationCases: [kase("company_kyb", "under_review"), kase("ceo_kyc", ceo, ceo === "correction_required" ? "Dark video" : null), kase("authority", "under_review")],
      ...patch,
    });
  const before = me({ accountCategory: "legal_entity_operator", mobile: mobile({ recorded: false, ownershipMatchStatus: "not_recorded" }) });
  assert.equal(states(before).ownership, "locked");
  assert.equal(buildJourney(before).currentStepId, "company");

  const waiting = buildJourney(company({}));
  assert.equal(waiting.steps.find((s) => s.id === "ceo")?.state, "in_progress", "not a failed check");
  assert.deepEqual([waiting.currentStepId, waiting.status], ["ownership", "action_available"]);
  // Another number can be entered here, so a mismatch needs no support.
  const wrong = buildJourney(company({ mobile: mobile({ ownershipMatchStatus: "mismatched" }) }));
  assert.deepEqual([wrong.currentStepId, wrong.steps.find((s) => s.id === "ownership")?.actionable], ["ownership", true]);

  const proven = mobile({ ownershipMatchStatus: "matched", accessVerified: true });
  // A video of an earlier number or person does not count: the server says whether evidence stands.
  assert.equal(states(company({ mobile: proven, visualKyc: "submitted" })).visual, "current");
  const stored = { mobile: proven, visualKyc: "submitted" as const, representative: { boardListingFinished: true, identityEvidenceRecorded: true } };
  assert.equal(buildJourney(company(stored, "under_review")).status, "awaiting_review");
  assert.equal(states(company(stored, "under_review")).visual, "complete");
  // A returned case has lost its evidence: the company form does not close it, the video step follows.
  const returned = { ...stored, representative: { boardListingFinished: true, identityEvidenceRecorded: false } };
  assert.equal(states(company(returned, "correction_required")).visual, "correction_required");
  assert.deepEqual([buildJourney(company(returned)).currentStepId, states(company(returned)).visual], ["visual", "current"]);
  // Approved before the personal steps existed: the approval stays, the steps are open until the evidence is there.
  const early = buildJourney(company({}, "approved"));
  assert.deepEqual([early.steps.find((s) => s.id === "ceo")?.state, early.currentStepId, early.status], ["approved", "ownership", "action_available"]);
  assert.equal(states(company({ mobile: proven }, "approved")).visual, "current");
  assert.equal(states(company(stored, "approved")).visual, "complete");
  assert.equal(states(company({ representative: null }, "approved")).ownership, "locked");
  // Another video is asked for on the approved case: the reason is shown at the video step, not at the approval.
  const again = buildJourney(company({ mobile: proven, verificationCases: [kase("company_kyb", "approved"), kase("ceo_kyc", "approved", "Face not visible"), kase("authority", "approved")] }));
  const [ceoStep, videoStep] = ["ceo", "visual"].map((id) => again.steps.find((s) => s.id === id));
  assert.deepEqual([ceoStep?.state, videoStep?.state, videoStep?.correctionReason, videoStep?.actionable], ["approved", "correction_required", "Face not visible", true]);
  assert.deepEqual([again.status, again.currentStepId], ["correction_required", "visual"]);
  // A rejected case of the company closes the CEO case and the personal steps, whatever the CEO case waits for.
  for (const [companyStatus, authorityStatus] of [["approved", "rejected"], ["rejected", "approved"]]) {
    for (const ceo of ["approved", "correction_required", "in_progress"]) {
      const refused = buildJourney(company({
        mobile: proven,
        verificationCases: [kase("company_kyb", companyStatus), kase("ceo_kyc", ceo, "Dark video"), kase("authority", authorityStatus)],
      }));
      assert.deepEqual([refused.steps.some((s) => s.actionable), refused.primaryAction, refused.status], [false, null, "rejected"], `${companyStatus}, ${ceo}`);
      assert.equal(refused.steps.find((s) => s.id === "visual")?.state, "locked");
    }
  }
  const retry = company({ ...stored, representative: { boardListingFinished: false, identityEvidenceRecorded: true } });
  assert.deepEqual([states(retry).ceo, states(retry).visual], ["technical_failure", "complete"]);
});

test("non-Iranian: passport first, then support reviews without applicant action", () => {
  const fresh = buildJourney(me({ accountCategory: "non_iranian_individual", mobile: mobile({ recorded: false, ownershipMatchStatus: "not_recorded" }) }));
  assert.deepEqual(fresh.steps.map((s) => s.id), ["registration", "passport", "identity_review", "mobile_review"]);
  assert.equal(fresh.currentStepId, "passport");
  const review = buildJourney(
    me({ accountCategory: "non_iranian_individual", passportRecorded: true, verificationCases: [kase("non_iranian_identity", "under_review")] }),
  );
  assert.equal(review.status, "awaiting_review");
  assert.equal(review.steps.find((s) => s.id === "mobile_review")?.state, "support_handled");
  assert.equal(review.primaryAction, null);
});

test("non-Iranian: after the details only a missing or refused passport image is asked for, and only while files are taken", () => {
  const passportOf = (patch: Partial<SessionMeResponse>, status = "under_review") => {
    const journey = buildJourney(me({
      accountCategory: "non_iranian_individual", passportRecorded: true, uploadsOpen: true, verificationCases: [kase("non_iranian_identity", status)], ...patch,
    }));
    const passport = journey.steps.find((s) => s.id === "passport");
    return [passport?.state, Boolean(passport?.fileNeeded), journey.currentStepId === "passport"];
  };
  const asked = ["current", true, true];
  const settled = ["complete", false, false];
  assert.deepEqual(passportOf({ passportImage: "missing" }), asked);
  assert.deepEqual(passportOf({ passportImage: "infected" }), asked);
  assert.deepEqual(passportOf({ passportImage: "scanning" }), settled);
  assert.deepEqual(passportOf({ passportImage: "clean" }), settled);
  assert.deepEqual(passportOf({ passportImage: "missing", uploadsOpen: false }), settled);
  assert.deepEqual(passportOf({ passportImage: null }), settled);
  assert.deepEqual(passportOf({}), settled, "a server that does not name the image");
  assert.deepEqual(passportOf({ passportImage: "missing" }, "approved"), settled);
});

test("an unknown account category gets no unsupported operations", () => {
  const journey = buildJourney(me({ accountCategory: "future_category" }));
  assert.equal(journey.status, "unsupported");
  assert.equal(journey.primaryAction, null);
  assert.deepEqual(journey.steps.map((s) => s.id), ["registration"]);
});

test("counts use Persian digits in Persian and Latin digits in English", () => {
  assert.equal(formatCount(3, "fa"), "۳");
  assert.equal(formatCount(3, "en"), "3");
});

test("a foreign company enters its details and the CEO's passport first, without any provider", () => {
  const files = { registration: "missing", "ceo-passport": "missing", "signing-authority": "missing" } as const;
  const company = (view: object, cases: Case[] = []) => me({
    accountCategory: "legal_entity_operator", verificationCases: cases,
    providers: { shahkar: false, smsOtp: false, visualKyc: false, corporateKyb: false },
    foreignCompany: { ceoStepAvailable: true, submitted: cases.length > 0, uploadsOpen: false, files, ...view },
  });
  const journey = buildJourney(company({}));
  assert.deepEqual(journey.steps.map((s) => [s.id, s.state, s.actionable]), [
    ["registration", "complete", false], ["foreign_company", "current", true], ["foreign_ceo", "current", true], ["foreign_authority", "locked", false],
  ]);
  assert.equal(buildJourney(company({ ceoStepAvailable: false })).status, "temporarily_unavailable");

  const submitted = ["company_kyb", "ceo_kyc", "authority"].map((k) => kase(k, "under_review"));
  assert.equal(buildJourney(company({}, submitted)).status, "awaiting_review", "nothing to do while files are not accepted");
  const uploads = buildJourney(company({ uploadsOpen: true, files: { registration: "clean", "ceo-passport": "infected", "signing-authority": "scanning" } }, submitted));
  assert.deepEqual(uploads.steps.map((s) => s.state), ["complete", "awaiting_review", "current", "awaiting_review"]);
  assert.equal(uploads.currentStepId, "foreign_ceo");
  assert.deepEqual(uploads.steps.map((s) => Boolean(s.fileNeeded)), [false, false, true, false], "only a submitted step without a usable file asks for one");
  assert.equal(uploads.steps[2].actionable, true);
  for (const other of [journey, buildJourney(company({}, submitted))]) assert.ok(other.steps.every((s) => !s.fileNeeded));

  const returned = buildJourney(company({ uploadsOpen: true }, [kase("company_kyb", "approved"), kase("ceo_kyc", "rejected"), kase("authority", "correction_required", "Unreadable")]));
  assert.deepEqual(returned.steps.slice(1).map((s) => [s.state, s.actionable, s.correctionReason]), [
    ["approved", false, null], ["rejected", false, null], ["correction_required", true, "Unreadable"],
  ]);

  const earlier = buildJourney(company({ uploadsOpen: true, submitted: false }, submitted));
  assert.ok(earlier.steps.every((s) => !s.actionable), "no file without submitted details");
  const refused = company({ uploadsOpen: true }, [kase("company_kyb", "rejected"), kase("ceo_kyc", "correction_required", "Unreadable"), kase("authority", "under_review")]);
  assert.deepEqual(buildJourney(refused).steps[2].state, "locked");
  assert.equal(foreignDetailsOpen(refused, "foreign_ceo"), false);
});
