/**
 * Released allocations and the cause of a release (Decision D-281): types, words and the checks
 * the form makes before it sends. The owning service decides; it repeats every check.
 */
export const RELEASE_CAUSES = ["participant", "platform", "organizer", "outside", "undetermined"] as const;
export type ReleaseCause = (typeof RELEASE_CAUSES)[number];

export type ReleaseCauseEntry = { causeId: string; cause: string; reason: string; evidenceReference: string | null; recordedAt: string; recordedBy: string };
export type ReleasedObligation = { obligationId: string; liableSide: string; liablePartyId: string; feeAmountIrr: string; recordedAt: string; disposition: string };
export type ReleasedAllocation = {
  allocationId: string;
  opportunityId: string;
  releasedAt: string | null;
  releaseReason: string | null;
  cause: string;
  /** Null while nothing was recorded. */
  causeInForce: ReleaseCauseEntry | null;
  history: ReleaseCauseEntry[];
  obligations: ReleasedObligation[];
};
export type ReleasedAllocationPage = { items: ReleasedAllocation[]; nextAfter: string | null };

export const RELEASE_CAUSE_LABELS: Record<string, string> = {
  participant: "شرکت‌کننده",
  platform: "اختلال سامانه",
  organizer: "برگزارکننده",
  outside: "عامل بیرونی دیگر",
  undetermined: "هنوز مشخص نیست",
};

export const DISPOSITION_LABELS: Record<string, string> = {
  held_undetermined: "در انتظار تعیین علت",
  payable_pending_invoice: "قابل پرداخت، صورتحساب صادر نشده",
  closed_without_invoice: "بدون کارمزد بسته شد",
  invoiced: "صورتحساب صادر شده",
  held_organizer_rule_open: "نگه داشته شده تا تعیین قاعده",
};

/** What the choice does to the participant's fee, in the words shown before it is sent. */
export const RELEASE_CAUSE_EFFECTS: Record<ReleaseCause, string> = {
  participant: "کارمزد شرکت‌کننده قابل پرداخت می‌ماند. این کار صورتحسابی صادر نمی‌کند.",
  platform: "شرکت‌کننده برای این تخصیص کارمزدی نمی‌پردازد. این تصمیم قطعی است و بعداً عوض نمی‌شود.",
  organizer: "شرکت‌کننده برای این تخصیص کارمزدی نمی‌پردازد. این تصمیم قطعی است و بعداً عوض نمی‌شود.",
  outside: "شرکت‌کننده برای این تخصیص کارمزدی نمی‌پردازد. این تصمیم قطعی است و بعداً عوض نمی‌شود.",
  undetermined: "بررسی ثبت می‌شود و مورد باز می‌ماند. کارمزدی مطالبه یا بسته نمی‌شود.",
};

/** These causes close the participant's obligation for good, so the form asks once more. */
export const isFinalCause = (cause: string): boolean => cause === "platform" || cause === "organizer" || cause === "outside";

export const participantObligation = (item: ReleasedAllocation): ReleasedObligation | null =>
  item.obligations.find((o) => o.liableSide === "winning_participant") ?? null;

/** A cause can be recorded until the participant's obligation is invoiced or closed. */
export function canRecordCause(item: ReleasedAllocation): boolean {
  const disposition = participantObligation(item)?.disposition;
  return disposition === "held_undetermined" || disposition === "payable_pending_invoice";
}

export type CauseForm = { cause: string; reason: string; evidenceReference: string };
export type CauseProblems = Partial<Record<keyof CauseForm, string>>;

/** The same limits as the service. A decided cause names what it rests on. */
export function causeProblems(form: CauseForm): CauseProblems {
  const problems: CauseProblems = {};
  if (!(RELEASE_CAUSES as readonly string[]).includes(form.cause)) problems.cause = "علت را انتخاب کنید.";
  const reason = form.reason.trim().length;
  if (reason < 3 || reason > 2000) problems.reason = "دلیل را بنویسید (۳ تا ۲۰۰۰ نویسه).";
  const evidence = form.evidenceReference.trim().length;
  if (evidence > 500) problems.evidenceReference = "نشانی مدرک حداکثر ۵۰۰ نویسه است.";
  else if (evidence === 0 && form.cause !== "undetermined") problems.evidenceReference = "برای این علت، نشانی مدرک لازم است.";
  return problems;
}

/** Body of the command. It names the cause the operator saw, so a decision never rests on an old screen. */
export function causeBody(form: CauseForm, item: ReleasedAllocation) {
  const evidence = form.evidenceReference.trim();
  return {
    cause: form.cause,
    reason: form.reason.trim(),
    evidenceReference: evidence === "" ? null : evidence,
    expectedCauseId: item.causeInForce?.causeId ?? null,
  };
}
