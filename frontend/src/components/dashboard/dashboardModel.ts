import type { SessionMeResponse } from "@/lib/auth/api";

/** Statuses stored on verification_case. Unknown values stay visible as server text. */
export const VERIFICATION_CASE_STATUSES = [
  "not_started",
  "in_progress",
  "under_review",
  "correction_required",
  "approved",
  "rejected",
  "technical_failure",
] as const;

export const REGISTRATION_LIFECYCLES = [
  "pending_email",
  "pending_password",
  "active_restricted",
  "active",
  "deactivated_incomplete",
] as const;

export type ReadinessState = "complete" | "not_recorded" | "documented" | "case";

export type ReadinessItem = {
  id: string;
  state: ReadinessState;
  labelKey: string;
  caseStatus: string | null;
};

export type WorkspaceAction = {
  id: string;
  href: "/verification";
  labelKey: string;
  caseStatus: string | null;
};

const REVIEW_STATUSES = new Set(["under_review", "in_progress"]);

/** Verification case that records each documented step (data-models.md §2.5). */
export const STEP_CASE_KIND: Record<string, string> = {
  visual_kyc_direct_api: "iranian_individual_kyc",
  support_identity_review: "non_iranian_identity",
  support_mobile_review: "non_iranian_mobile",
  ceo_kyc: "ceo_kyc",
  company_kyb: "company_kyb",
  authority_verification: "authority",
};

/**
 * Server-recorded progress for one step. Ownership match and SMS access come from the
 * mobile record; other steps from their own case. Nothing is inferred client-side.
 */
export function stepProgress(
  me: SessionMeResponse,
  step: string,
): { complete: boolean; status: string | null } {
  if (step === "national_id_mobile_ownership_match") {
    const status = me.mobile.recorded ? me.mobile.ownershipMatchStatus : null;
    return { complete: status === "matched", status: status === "not_checked" ? null : status };
  }
  if (step === "sms_access_verification") {
    return { complete: me.mobile.accessVerified, status: null };
  }
  const kind = STEP_CASE_KIND[step] ?? step;
  const found = me.verificationCases.find((item) => item.caseKind === kind);
  return { complete: found?.status === "approved", status: found?.status ?? null };
}

/**
 * Documented account facts only. Does not invent eligibility or completion percentages.
 * `nextSteps` from identity are the approved sequence for the account category.
 * A missing verification case is not treated as a rejected submission.
 */
export function readinessItems(me: SessionMeResponse): ReadinessItem[] {
  const items: ReadinessItem[] = [
    {
      id: "email",
      state: me.emailVerified ? "complete" : "documented",
      labelKey: "readinessItem.email",
      caseStatus: null,
    },
    {
      id: "password",
      state: me.passwordSet ? "complete" : "documented",
      labelKey: "readinessItem.password",
      caseStatus: null,
    },
    {
      id: "mobile",
      state: me.mobile.recorded ? "complete" : "not_recorded",
      labelKey: "readinessItem.mobile",
      caseStatus: me.mobile.recorded ? me.mobile.ownershipMatchStatus : null,
    },
  ];
  for (const step of me.nextSteps) {
    const progress = stepProgress(me, step);
    items.push({
      id: step,
      state: progress.complete ? "complete" : progress.status ? "case" : "documented",
      labelKey: `steps.${step}`,
      caseStatus: progress.status,
    });
  }
  return items;
}

/**
 * At most four documented next steps that are not already approved.
 * An approved case is not shown as work still to submit.
 * Tasks stay separate from notifications.
 */
function pendingActions(me: SessionMeResponse): WorkspaceAction[] {
  return me.nextSteps
    .filter((step) => !stepProgress(me, step).complete)
    .map((step) => ({
      id: step,
      href: "/verification",
      labelKey: `steps.${step}`,
      caseStatus: stepProgress(me, step).status,
    }));
}

export function pendingActionCount(me: SessionMeResponse): number {
  return pendingActions(me).length;
}

export function actionItems(me: SessionMeResponse): WorkspaceAction[] {
  return pendingActions(me).slice(0, 4);
}

/**
 * One primary action. Participation stays blocked on the current session contract,
 * so the action stays on the existing verification route.
 */
export function welcomeAction(me: SessionMeResponse): { href: "/verification"; labelKey: string } {
  const underReview = me.verificationCases.some((item) => REVIEW_STATUSES.has(item.status));
  if (underReview || me.accountCategory === "non_iranian_individual") {
    return { href: "/verification", labelKey: "welcomeAction.viewReview" };
  }
  return { href: "/verification", labelKey: "welcomeAction.completeVerification" };
}

export function isKnownLifecycle(value: string): boolean {
  return (REGISTRATION_LIFECYCLES as readonly string[]).includes(value);
}

export function isKnownCaseStatus(value: string): boolean {
  return (VERIFICATION_CASE_STATUSES as readonly string[]).includes(value);
}

/** Presentation only. Does not change the stored instant. */
export function formatWorkspaceDate(locale: string, now: Date): string {
  const tag = locale.startsWith("fa") ? "fa-IR-u-ca-persian" : "en-GB";
  return new Intl.DateTimeFormat(tag, {
    timeZone: "Asia/Tehran",
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(now);
}

/** Relative text is informational. A zero remainder does not close a competition. */
export function deadlinePresentation(iso: string, now: Date, locale: string): {
  absolute: string;
  remainingMs: number;
} | null {
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return null;
  const tag = locale.startsWith("fa") ? "fa-IR-u-ca-persian" : "en-GB";
  const absolute = new Intl.DateTimeFormat(tag, {
    timeZone: "Asia/Tehran",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(instant);
  return { absolute, remainingMs: instant.getTime() - now.getTime() };
}
