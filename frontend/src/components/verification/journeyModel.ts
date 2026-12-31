import type { ForeignCompanyFile, ForeignCompanyView, SessionMeResponse } from "@/lib/auth/api";

/**
 * Verification journey read model for the Main PWA (RA1–RA3, RA9; D-137 §§4–5).
 *
 * Pure presentation logic over `GET /api/v1/auth/session/me`. It never decides approval,
 * eligibility or participation: every state below is a direct reading of a server fact,
 * and anything the server does not state stays neutral. The dashboard and `/verification`
 * share this module so both surfaces describe the same step, state and next action.
 */

/** Per-step presentation state. Not a domain status; see `data-models.md` §2.5 for those. */
export type StepState =
  | "complete"
  | "current"
  | "locked"
  | "in_progress"
  | "awaiting_review"
  | "correction_required"
  | "approved"
  | "rejected"
  | "technical_failure"
  | "provider_unavailable"
  | "needs_support"
  | "support_handled";

export type StepId =
  | "registration"
  | "ownership"
  | "possession"
  | "visual"
  | "review"
  | "passport"
  | "identity_review"
  | "mobile_review"
  | "company"
  | "ceo"
  | "authority"
  | "foreign_company"
  | "foreign_ceo"
  | "foreign_authority";

export type ForeignStepId = Extract<StepId, `foreign_${string}`>;

export type JourneyStep = {
  id: StepId;
  state: StepState;
  /** The applicant can act on this step now from `/verification`. */
  actionable: boolean;
  /** Reviewer text for a correction request, exactly as the server returned it. */
  correctionReason: string | null;
  /** The details are submitted and only the file of the step is missing. Changes the wording, not the state. */
  fileNeeded?: true;
};

/** Overall account verification situation, in priority order of what the user should see. */
export type JourneyStatus =
  | "correction_required"
  | "action_available"
  | "awaiting_review"
  | "approved"
  | "rejected"
  | "needs_support"
  | "temporarily_unavailable"
  | "unsupported";

export type PrimaryActionKey = "start" | "continue" | "correct" | "retry";

export type Journey = {
  category: string;
  steps: JourneyStep[];
  /** Steps whose server fact is complete or approved. Counts steps, not a percentage. */
  completedCount: number;
  totalCount: number;
  status: JourneyStatus;
  /** Step to open first: a correction, else the first step the applicant can act on. */
  currentStepId: StepId | null;
  /** Present only when the applicant has something to do now. */
  primaryAction: PrimaryActionKey | null;
};

type CaseView = SessionMeResponse["verificationCases"][number];

/** Statuses in which identity still accepts an applicant submission. */
const APPLICANT_ACTIONABLE = new Set(["not_started", "in_progress", "correction_required"]);
const DONE: ReadonlySet<StepState> = new Set(["complete", "approved"]);

export const SUPPORTED_CATEGORIES = [
  "iranian_individual",
  "non_iranian_individual",
  "legal_entity_operator",
] as const;

function caseOf(me: SessionMeResponse, kind: string): CaseView | null {
  return me.verificationCases.find((c) => c.caseKind === kind) ?? null;
}

function step(id: StepId, state: StepState, actionable = false, correctionReason: string | null = null): JourneyStep {
  return { id, state, actionable, correctionReason };
}

/** The server reports the newest case of each kind. */
const hasRejection = (me: SessionMeResponse) => me.verificationCases.some((c) => c.status === "rejected");

/** Email and password are prerequisites of the limited dashboard itself. */
function registrationStep(me: SessionMeResponse): JourneyStep {
  return step("registration", me.emailVerified && me.passwordSet ? "complete" : "in_progress");
}

/** Reviewer-owned status of a submitted case. Applicant action happens on the submission step. */
function reviewState(kase: CaseView | null): StepState {
  switch (kase?.status) {
    case "under_review":
      return "awaiting_review";
    case "approved":
      return "approved";
    case "rejected":
      return "rejected";
    case "correction_required":
      return "correction_required";
    default:
      return "locked";
  }
}

/**
 * Number, code and video of one person, whose evidence belongs to `kase`. `ready` false: the step before
 * them is not done yet. `givesNumber`: the applicant enters the number here, so a wrong one is corrected here.
 */
function personalSteps(
  me: SessionMeResponse,
  kase: CaseView | null,
  { ready, givesNumber, videoStored }: { ready: boolean; givesNumber: boolean; videoStored: boolean },
): JourneyStep[] {
  // A CEO case approved without the person's evidence keeps these steps open; a rejected case closes them.
  const open = !hasRejection(me) && (!kase || APPLICANT_ACTIONABLE.has(kase.status)
    || (kase.caseKind === "ceo_kyc" && kase.status === "approved" && me.representative?.identityEvidenceRecorded === false));
  /** The reviewer asked this person for another video, on a returned case or on an approved CEO case. */
  const videoAsked = kase?.status === "correction_required" || (kase?.status === "approved" && Boolean(kase.correctionReason));
  const ownershipStatus = me.mobile.ownershipMatchStatus;
  const matched = me.mobile.recorded && ownershipStatus === "matched";
  const possessed = me.mobile.accessVerified;

  let ownership: JourneyStep;
  if (matched) ownership = step("ownership", "complete");
  else if (!open || !ready) ownership = step("ownership", "locked");
  else if (!givesNumber && (!me.mobile.recorded || ownershipStatus === "mismatched")) ownership = step("ownership", "needs_support");
  else if (!me.providers.shahkar) ownership = step("ownership", "provider_unavailable");
  else if (ownershipStatus === "indeterminate" || ownershipStatus === "technical_failure") {
    ownership = step("ownership", "technical_failure", true);
  } else ownership = step("ownership", "current", true);

  let possession: JourneyStep;
  if (possessed) possession = step("possession", "complete");
  else if (!open || !matched) possession = step("possession", "locked");
  else if (!me.providers.smsOtp) possession = step("possession", "provider_unavailable");
  else possession = step("possession", "current", true);

  let visual: JourneyStep;
  const prerequisites = matched && possessed;
  if (videoStored && !videoAsked) visual = step("visual", "complete");
  else if (!open || !prerequisites) visual = step("visual", "locked");
  else if (videoAsked) {
    visual = step("visual", "correction_required", me.providers.visualKyc, kase?.correctionReason ?? null);
  } else if (!me.providers.visualKyc) visual = step("visual", "provider_unavailable");
  else if (me.visualKyc === "temporarily_unavailable") visual = step("visual", "technical_failure", true);
  else visual = step("visual", "current", true);

  return [ownership, possession, visual];
}

function iranianSteps(me: SessionMeResponse): JourneyStep[] {
  const kase = caseOf(me, "iranian_individual_kyc");
  const submitted = kase !== null && !APPLICANT_ACTIONABLE.has(kase.status);
  const personal = personalSteps(me, kase, { ready: true, givesNumber: false, videoStored: submitted });
  const review = step("review", reviewState(kase), false, kase?.status === "correction_required" ? kase.correctionReason : null);
  return [registrationStep(me), ...personal, review];
}

function nonIranianSteps(me: SessionMeResponse): JourneyStep[] {
  const identity = caseOf(me, "non_iranian_identity");
  const mobile = caseOf(me, "non_iranian_mobile");
  const open = !identity || APPLICANT_ACTIONABLE.has(identity.status);

  let passport: JourneyStep;
  if (!open) {
    const fileNeeded = identity?.status === "under_review" && me.passportRecorded && Boolean(me.uploadsOpen)
      && (me.passportImage === "missing" || me.passportImage === "infected");
    passport = fileNeeded ? { ...step("passport", "current", true), fileNeeded } : step("passport", "complete");
  }
  else if (identity?.status === "correction_required") {
    passport = step("passport", "correction_required", true, identity.correctionReason);
  } else passport = step("passport", "current", true);

  const identityReview = step("identity_review", reviewState(identity));
  let mobileReview: JourneyStep;
  if (!mobile) mobileReview = step("mobile_review", "support_handled");
  else if (mobile.status === "in_progress" || mobile.status === "not_started") {
    mobileReview = step("mobile_review", "support_handled");
  } else if (mobile.status === "correction_required") {
    // Support collects mobile corrections; there is no applicant submission for this case.
    mobileReview = step("mobile_review", "needs_support", false, mobile.correctionReason);
  } else mobileReview = step("mobile_review", reviewState(mobile));

  return [registrationStep(me), passport, identityReview, mobileReview];
}

function legalEntitySteps(me: SessionMeResponse): JourneyStep[] {
  const parts: Array<[StepId, string]> = [
    ["company", "company_kyb"],
    ["ceo", "ceo_kyc"],
    ["authority", "authority"],
  ];
  const steps = parts.map(([id, kind]) => {
    const kase = caseOf(me, kind);
    // An open CEO case waits for the personal steps, which a rejected case of the company closes.
    if (kind === "ceo_kyc" && hasRejection(me) && (!kase || APPLICANT_ACTIONABLE.has(kase.status))) return step(id, "locked");
    if (kase?.status === "correction_required") {
      return step(id, "correction_required", me.providers.corporateKyb, kase.correctionReason);
    }
    if (kase && !APPLICANT_ACTIONABLE.has(kase.status)) return step(id, reviewState(kase));
    if (!me.providers.corporateKyb) return step(id, "provider_unavailable");
    // The CEO case also waits for the person it names, who proves their identity in the steps below.
    if (kind === "ceo_kyc" && kase?.status === "in_progress" && me.representative?.boardListingFinished) return step(id, "in_progress");
    // A corporate case left in progress after a submission means a provider check did not finish.
    if (kase?.status === "in_progress" && me.companyIdentifiersRecorded) return step(id, "technical_failure", true);
    return step(id, "current", true);
  });
  const personal = personalSteps(me, caseOf(me, "ceo_kyc"), {
    ready: me.companyIdentifiersRecorded,
    givesNumber: true,
    videoStored: me.representative?.identityEvidenceRecorded ?? false,
  });
  return [registrationStep(me), ...steps, ...personal];
}

/** Which file belongs to which step of a foreign company. */
export const FOREIGN_FILE_OF: Record<ForeignStepId, ForeignCompanyFile> = {
  foreign_company: "registration", foreign_ceo: "ceo-passport", foreign_authority: "signing-authority",
};
const FOREIGN_CASE_OF: Record<ForeignStepId, string> = { foreign_company: "company_kyb", foreign_ceo: "ceo_kyc", foreign_authority: "authority" };

/** The steps of a foreign company whose details the applicant enters: the first time, or when a reviewer returned them. */
export function foreignDetailsOpen(me: SessionMeResponse, id: "foreign_company" | "foreign_ceo"): boolean {
  const kase = caseOf(me, FOREIGN_CASE_OF[id]);
  // A rejected case of the company closes an open CEO case, as on the Iranian path.
  if (id === "foreign_ceo" && hasRejection(me)) return false;
  return !kase || APPLICANT_ACTIONABLE.has(kase.status);
}

/**
 * A company registered outside Iran (D-209): its details and the CEO's passport go together to a person's
 * review, then one file per step. No provider takes part. Evidence of signing authority comes after the details.
 */
function foreignCompanySteps(me: SessionMeResponse, view: ForeignCompanyView): JourneyStep[] {
  const steps = (["foreign_company", "foreign_ceo", "foreign_authority"] as const).map((id) => {
    const kase = caseOf(me, FOREIGN_CASE_OF[id]);
    if (kase && !APPLICANT_ACTIONABLE.has(kase.status)) {
      const file = view.files[FOREIGN_FILE_OF[id]];
      // A file belongs to submitted details; a case from the Iranian form has none.
      const fileNeeded = view.submitted && kase.status === "under_review" && view.uploadsOpen && (file === "missing" || file === "infected");
      return fileNeeded ? { ...step(id, "current", true), fileNeeded } : step(id, reviewState(kase));
    }
    if (id === "foreign_ceo" && hasRejection(me)) return step(id, "locked");
    if (!view.ceoStepAvailable) return step(id, "provider_unavailable");
    if (kase?.status === "correction_required") return step(id, "correction_required", true, kase.correctionReason);
    return id === "foreign_authority" ? step(id, "locked") : step(id, "current", true);
  });
  return [registrationStep(me), ...steps];
}

function statusOf(steps: JourneyStep[]): JourneyStatus {
  const has = (state: StepState) => steps.some((s) => s.state === state);
  // A correction outranks everything: it is the reviewer's request to this applicant.
  if (has("correction_required")) return "correction_required";
  if (steps.some((s) => s.actionable)) return "action_available";
  if (has("awaiting_review") || has("in_progress") || has("support_handled")) return "awaiting_review";
  if (has("needs_support")) return "needs_support";
  if (has("rejected")) return "rejected";
  if (has("provider_unavailable")) return "temporarily_unavailable";
  // Steps left locked behind a decided case (for example a manual decision) are not outstanding work.
  if (has("approved") && steps.every((s) => DONE.has(s.state) || s.state === "locked")) return "approved";
  return "awaiting_review";
}

function currentStepOf(steps: JourneyStep[]): StepId | null {
  const correction = steps.find((s) => s.state === "correction_required" && s.actionable);
  if (correction) return correction.id;
  const actionable = steps.find((s) => s.actionable);
  if (actionable) return actionable.id;
  const attention = steps.find((s) => !DONE.has(s.state) && s.state !== "locked");
  return attention?.id ?? null;
}

function primaryActionOf(steps: JourneyStep[], currentId: StepId | null): PrimaryActionKey | null {
  const current = steps.find((s) => s.id === currentId);
  if (!current?.actionable) return null;
  if (current.state === "correction_required") return "correct";
  if (current.state === "technical_failure") return "retry";
  const started = steps.some((s) => s.id !== "registration" && s.state !== "current" && s.state !== "locked" && s.state !== "provider_unavailable");
  return started ? "continue" : "start";
}

/** Builds the journey for the account category the server reports. Unknown categories get no steps. */
export function buildJourney(me: SessionMeResponse): Journey {
  let steps: JourneyStep[];
  switch (me.accountCategory) {
    case "iranian_individual":
      steps = iranianSteps(me);
      break;
    case "non_iranian_individual":
      steps = nonIranianSteps(me);
      break;
    case "legal_entity_operator":
      steps = me.foreignCompany ? foreignCompanySteps(me, me.foreignCompany) : legalEntitySteps(me);
      break;
    default:
      steps = [registrationStep(me)];
  }
  const supported = (SUPPORTED_CATEGORIES as readonly string[]).includes(me.accountCategory);
  const currentStepId = supported ? currentStepOf(steps) : null;
  return {
    category: me.accountCategory,
    steps,
    completedCount: steps.filter((s) => DONE.has(s.state)).length,
    totalCount: steps.length,
    status: supported ? statusOf(steps) : "unsupported",
    currentStepId,
    primaryAction: supported ? primaryActionOf(steps, currentStepId) : null,
  };
}

/** Visual tone for a step or status badge. Provider problems are never shown as a rejection. */
export function stepTone(state: StepState): "success" | "info" | "warning" | "error" | "neutral" | "current" {
  switch (state) {
    case "complete":
    case "approved":
      return "success";
    case "awaiting_review":
    case "in_progress":
    case "support_handled":
      return "info";
    case "correction_required":
    case "technical_failure":
    case "provider_unavailable":
    case "needs_support":
      return "warning";
    case "rejected":
      return "error";
    case "current":
      return "current";
    default:
      return "neutral";
  }
}

export function statusTone(status: JourneyStatus): "success" | "info" | "warning" | "error" | "neutral" {
  switch (status) {
    case "approved":
      return "success";
    case "awaiting_review":
    case "action_available":
      return "info";
    case "rejected":
      return "error";
    case "unsupported":
      return "neutral";
    default:
      return "warning";
  }
}

/** Persian digits in the Persian interface, Latin digits in English (design-system §7.4). */
export function formatCount(value: number, locale: string | undefined): string {
  return value.toLocaleString(locale?.startsWith("fa") ? "fa-IR" : "en-GB");
}
