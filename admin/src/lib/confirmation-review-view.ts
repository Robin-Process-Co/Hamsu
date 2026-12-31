import type { StatusTone } from "../components/ui/Status";
import { marketTs } from "./market-admin-labels";

/** What the pages of the result-confirmation review show and check (D-323). The service decides; nothing here is a permission. */

export const REVIEW_STATE_LABELS = {
  in_review: "در حال بررسی",
  extended: "مهلت تمدید شده",
  establishment_pending: "در انتظار برقراری معامله",
  established: "معامله برقرار شد",
  released: "آزادشده",
} as const;
export type ReviewState = keyof typeof REVIEW_STATE_LABELS;
export const REVIEW_STATE_TONES: Record<ReviewState, StatusTone> = {
  in_review: "wait", extended: "wait", establishment_pending: "wait", established: "good", released: "bad",
};
export const OPENING_REASON_LABELS: Record<string, string> = {
  organizer_not_confirmed: "برگزارکننده تا پایان مهلت تأیید نکرد",
  both_not_confirmed: "هیچ‌یک از دو طرف تا پایان مهلت تأیید نکرد",
};

export type ReviewCase = {
  allocationId: string; opportunityId: string; state: ReviewState; openingReason: string; openedAt: string; limitAt: string; limitPassedAt: string | null;
  remainingSeconds: number | null; participantConfirmedAt: string | null; organizerConfirmedAt: string | null; confirmDeadline: string | null;
  extension: { extendedAt: string; hours: number; endsAt: string; operatorId: string } | null;
  establishedAt: string | null; releasedAt: string | null; releaseReason: string | null;
};
export type ReviewStep = { step: string; actorId: string; note: string | null; detail: Record<string, unknown> | null; recordedAt: string };
export type ReviewDetail = ReviewCase & { steps: ReviewStep[] };

const object = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === "string" && value !== "";
const optional = (value: unknown): value is string | null => value === null || typeof value === "string";
const OPTIONAL = ["limitPassedAt", "participantConfirmedAt", "organizerConfirmedAt", "confirmDeadline", "establishedAt", "releasedAt", "releaseReason"] as const;

function isCase(value: unknown): value is ReviewCase {
  if (!object(value) || !text(value.state) || !Object.prototype.hasOwnProperty.call(REVIEW_STATE_LABELS, value.state)) return false;
  if (![value.allocationId, value.opportunityId, value.openingReason, value.openedAt, value.limitAt].every(text)) return false;
  if (!OPTIONAL.every((name) => optional(value[name]))) return false;
  if (value.remainingSeconds !== null && typeof value.remainingSeconds !== "number") return false;
  const { extension } = value;
  return extension === null || (object(extension) && typeof extension.hours === "number" && [extension.extendedAt, extension.endsAt, extension.operatorId].every(text));
}

/** Null for an answer this page does not understand: half a list is not shown as the whole. */
export function parseReviewList(body: unknown): ReviewCase[] | null {
  return object(body) && Array.isArray(body.cases) && body.cases.every(isCase) ? body.cases : null;
}

export function parseReviewDetail(body: unknown): ReviewDetail | null {
  if (!isCase(body)) return null;
  const { steps } = body as ReviewCase & { steps?: unknown };
  const known = Array.isArray(steps) && steps.every((s) => object(s) && text(s.step) && text(s.actorId) && optional(s.note) && (s.detail === null || object(s.detail)) && text(s.recordedAt));
  return known ? (body as ReviewDetail) : null;
}

export const isOpenCase = (item: ReviewCase): boolean => item.state !== "established" && item.state !== "released";
/** The service gives the open cases first and at most this many in all. */
export const REVIEW_LIST_LIMIT = 200;

const fa = (value: number) => value.toLocaleString("fa-IR", { useGrouping: false });

/** Time to the limit, as the service counted it when the page was read. */
export function remainingWords(seconds: number | null): string {
  if (seconds === null) return "—";
  if (seconds <= 0) return "تمام شده";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours === 0 && minutes === 0) return "کمتر از یک دقیقه";
  return [hours > 0 ? `${fa(hours)} ساعت` : "", minutes > 0 ? `${fa(minutes)} دقیقه` : ""].filter(Boolean).join(" و ");
}

/** Why the window cannot be extended now, or null. The service checks the same again. */
export function extensionBlocked(item: ReviewCase): string | null {
  if (item.extension) return "مهلت این پرونده یک بار تمدید شده است.";
  if (item.state !== "in_review") return "این پرونده اکنون در حال بررسی نیست.";
  if (item.limitPassedAt || item.remainingSeconds === null || item.remainingSeconds <= 0) return "سقف زمان بررسی گذشته است.";
  return null;
}

/** Why the case cannot be closed by hand now, or null. The service checks the same again. */
export function closingBlocked(item: ReviewCase): string | null {
  if (item.state === "extended") return "مهلت تمدید هنوز باز است و پایان آن نتیجه را تعیین می‌کند.";
  return item.state === "in_review" ? null : "این پرونده اکنون در حال بررسی نیست.";
}
export const CLOSING_REASON_REQUIRED = "دلیل بستن را بنویسید (دست‌کم ۳ نویسه).";

/** D-323: at most 24 hours. The published limit may be lower; the service then refuses the number. */
export const EXTENSION_HOURS = Array.from({ length: 24 }, (_, i) => i + 1);
export const TEXT_LIMIT = 2000;
export const NOTE_REQUIRED = "یادداشت را بنویسید (دست‌کم ۳ نویسه).";
export function extensionProblems(hours: string, reason: string): { hours?: string; reason?: string } {
  return {
    ...(EXTENSION_HOURS.includes(Number(hours)) ? {} : { hours: "تعداد ساعت را انتخاب کنید." }),
    ...(reason.trim().length >= 3 ? {} : { reason: "دلیل تمدید را بنویسید (دست‌کم ۳ نویسه)." }),
  };
}

/** When the new window ends. It never goes beyond the limit of the case. */
export function windowEnd(item: ReviewCase, hours: number): string {
  return item.remainingSeconds !== null && hours * 3600 >= item.remainingSeconds
    ? `مهلت تازه با سقف زمان بررسی تمام می‌شود: ${marketTs(item.limitAt)}.`
    : `مهلت تازه ${fa(hours)} ساعت پس از ثبت تمام می‌شود.`;
}

const STEP_LABELS: Record<string, string> = {
  opened: "شروع بررسی", noted: "یادداشت", extended: "تمدید مهلت", window_restarted: "شروع دوبارهٔ مهلت تمدید", returned: "بازگشت به بررسی", limit_passed: "پایان سقف زمان بررسی", cancelled: "بستن پرونده",
};
export const stepWord = (step: string): string => STEP_LABELS[step] ?? `رویداد ناشناخته (${step})`;

const RELEASED_WORDS = "تخصیص بدون کارمزد و جریمه آزاد شد و ذخیره‌ای دعوت نمی‌شود.";
/** One plain sentence about what a step holds beside the operator's own words; null when there is nothing to add. */
export function stepFacts({ step, detail }: ReviewStep): string | null {
  const reason = detail && text(detail.reason) ? OPENING_REASON_LABELS[detail.reason] ?? null : null;
  if ((step === "opened" || step === "returned") && reason) return `${reason}.`;
  if (step === "extended" && detail && typeof detail.hours === "number" && text(detail.ends_at)) return `${fa(detail.hours)} ساعت، تا ${marketTs(detail.ends_at)}.`;
  if (step === "window_restarted" && detail && text(detail.ends_at)) return `دریافت کد تأیید مدتی ممکن نبود. مهلت تمدید از نو شروع شد، تا ${marketTs(detail.ends_at)}.`;
  // D-353: closing releases the allocation. A limit recorded before that decision released nothing at its time, and its record says so.
  const released = detail?.released === true;
  if (step === "limit_passed") return released ? `نتیجه تا این زمان تعیین نشد و پرونده بسته شد. ${RELEASED_WORDS}` : "نتیجه تا این زمان تعیین نشد. در آن زمان چیزی آزاد نشد.";
  if (step === "cancelled" && released) return RELEASED_WORDS;
  return null;
}

/** Codes that say that the case moved meanwhile. */
export const REVIEW_STALE = ["REVIEW_NOT_OPEN", "REVIEW_ALREADY_EXTENDED", "REVIEW_LIMIT_PASSED"] as const;
