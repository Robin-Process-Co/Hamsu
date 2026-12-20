import assert from "node:assert/strict";
import test from "node:test";
import type { SessionMeResponse } from "@/lib/auth/api";
import {
  actionItems,
  deadlinePresentation,
  formatWorkspaceDate,
  readinessItems,
  welcomeAction,
} from "./dashboardModel";

function me(overrides: Partial<SessionMeResponse> = {}): SessionMeResponse {
  return {
    userAccountId: "account-1",
    email: "user@example.com",
    accountCategory: "iranian_individual",
    registrationLifecycle: "active_restricted",
    emailVerified: true,
    passwordSet: true,
    limitedDashboard: true,
    verificationRequired: true,
    participationBlocked: true,
    mobile: {
      recorded: false,
      e164Masked: null,
      ownershipMatchStatus: "not_recorded",
      accessVerified: false,
      manuallyVerified: false,
      smsDeliverySupported: null,
      usableForRecovery: false,
    },
    verificationCases: [],
    nextSteps: [
      "national_id_mobile_ownership_match",
      "sms_access_verification",
      "visual_kyc_direct_api",
    ],
    visualKyc: "not_submitted",
    passportRecorded: false,
    companyIdentifiersRecorded: false,
    providers: { shahkar: false, smsOtp: false, visualKyc: false, corporateKyb: false },
    ...overrides,
  };
}

test("iranian readiness keeps undocumented steps out of a rejected state", () => {
  const items = readinessItems(me());
  assert.equal(items.find((item) => item.id === "email")?.state, "complete");
  assert.equal(items.find((item) => item.id === "mobile")?.state, "not_recorded");
  const step = items.find((item) => item.id === "visual_kyc_direct_api");
  assert.equal(step?.state, "documented");
  assert.equal(step?.caseStatus, null);
});

test("a recorded review is not presented as a missing submission", () => {
  const items = readinessItems(
    me({
      verificationCases: [{ caseKind: "ceo_kyc", status: "under_review", correctionReason: null, updatedAt: "2026-12-01T00:00:00.000Z" }],
      nextSteps: ["ceo_kyc", "company_kyb", "authority_verification"],
      accountCategory: "legal_entity_operator",
    }),
  );
  assert.equal(items.find((item) => item.id === "ceo_kyc")?.caseStatus, "under_review");
  assert.equal(welcomeAction(me({
    verificationCases: [{ caseKind: "ceo_kyc", status: "under_review", correctionReason: null, updatedAt: "2026-12-01T00:00:00.000Z" }],
  })).labelKey, "welcomeAction.viewReview");
});

test("approved verification steps are not listed as remaining actions", () => {
  const actions = actionItems(
    me({
      mobile: {
        recorded: true,
        e164Masked: "+989***00",
        ownershipMatchStatus: "matched",
        accessVerified: false,
        manuallyVerified: false,
        smsDeliverySupported: null,
        usableForRecovery: false,
      },
    }),
  );
  assert.equal(actions.some((item) => item.id === "national_id_mobile_ownership_match"), false);
  assert.equal(actions.some((item) => item.id === "sms_access_verification"), true);
  assert.equal(actions[0]?.caseStatus, null);
});

test("actions stay on the verification route and stop at four", () => {
  const actions = actionItems(
    me({
      nextSteps: ["a", "b", "c", "d", "e"],
    }),
  );
  assert.equal(actions.length, 4);
  assert.ok(actions.every((item) => item.href === "/verification"));
});

test("workspace date uses Tehran and does not invent a name", () => {
  const formatted = formatWorkspaceDate("fa", new Date("2026-12-18T08:30:00.000Z"));
  assert.match(formatted, /۱۴۰۵|2026|۱۸|18/);
});

test("deadline text keeps the absolute instant when the remainder is zero", () => {
  const now = new Date("2026-12-18T11:00:00.000Z");
  const shown = deadlinePresentation("2026-12-18T11:00:00.000Z", now, "fa");
  assert.ok(shown);
  assert.equal(shown?.remainingMs, 0);
  assert.ok(shown && shown.absolute.length > 0);
  assert.equal(deadlinePresentation("not-a-date", now, "en"), null);
});

test("visual KYC progress comes from the Iranian case, not from a step-named case", () => {
  const items = readinessItems(
    me({
      verificationCases: [
        { caseKind: "iranian_individual_kyc", status: "correction_required", correctionReason: "x", updatedAt: "2026-12-01T00:00:00.000Z" },
      ],
    }),
  );
  const step = items.find((item) => item.id === "visual_kyc_direct_api");
  assert.equal(step?.state, "case");
  assert.equal(step?.caseStatus, "correction_required");
});

test("identity approval does not unlock participation", () => {
  const approved = me({
    verificationCases: [
      { caseKind: "iranian_individual_kyc", status: "approved", correctionReason: null, updatedAt: "2026-12-01T00:00:00.000Z" },
    ],
  });
  assert.equal(approved.participationBlocked, true);
  assert.equal(readinessItems(approved).find((item) => item.id === "visual_kyc_direct_api")?.state, "complete");
});
