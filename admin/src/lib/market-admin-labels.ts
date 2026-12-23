/** Persian labels for the marketplace supervision screens. Unknown values are shown as received. */

export const OPPORTUNITY_STATES = [
  "Draft", "Pending approval", "Published", "Active", "Ended", "Allocating", "Closed, allocated", "Closed, no winner", "Cancelled",
] as const;

export const OPPORTUNITY_STATE_LABELS: Record<string, string> = {
  Draft: "پیش‌نویس",
  "Pending approval": "در انتظار تأیید",
  Published: "منتشرشده",
  Active: "فعال",
  Ended: "پایان‌یافته",
  Allocating: "در حال تخصیص",
  "Closed, allocated": "بسته‌شده، تخصیص‌یافته",
  "Closed, no winner": "بسته‌شده، بدون برنده",
  Cancelled: "لغوشده",
};

export const COMPETITION_PHASES = ["open", "closed", "cancelled"] as const;

export const COMPETITION_PHASE_LABELS: Record<string, string> = {
  open: "باز (پیش از پایان)",
  closed: "پایان‌یافته",
  cancelled: "لغوشده",
};

export const COMPETITION_OUTCOME_LABELS: Record<string, string> = {
  allocating: "در حال تخصیص",
  closed_allocated: "بسته‌شده، تخصیص‌یافته",
  closed_no_winner: "بسته‌شده، بدون برنده",
};

export const MODE_LABELS: Record<string, string> = { auction: "مزایده", tender: "مناقصه" };

export const ALLOCATION_STATUS_LABELS: Record<string, string> = {
  provisional: "انتخاب مشروط",
  finalized: "نهایی‌شده",
  released: "آزادشده",
  superseded: "جایگزین‌شده",
};

export const LIABLE_SIDE_LABELS: Record<string, string> = {
  organizer: "برگزارکننده",
  winning_participant: "شرکت‌کننده‌ی برنده",
};

export const INVOICE_STATUS_LABELS: Record<string, string> = {
  issued: "صادرشده",
  debt_posted: "ثبت‌شده به‌عنوان بدهی",
  partially_paid: "پرداخت جزئی",
  settled: "تسویه‌شده",
  voided: "باطل‌شده",
};

const ERROR_LABELS: Record<string, string> = {
  PERMISSION_KEY_NOT_APPROVED: "برای این عملیات هنوز مجوزی در کاتالوگ دسترسی تصویب نشده است. تا زمان تصویب، برای همه غیرفعال می‌ماند.",
  FORBIDDEN: "مجوز این عملیات برای حساب شما ثبت نشده است.",
  PERMISSION_LOOKUP_FAILED: "بررسی مجوز ممکن نشد. تغییری انجام نشد.",
  MARKET_COMMAND_UNAVAILABLE: "ارتباط با سرویس بازار برقرار نیست. تغییری انجام نشد.",
  MARKET_COMMAND_UNCONFIGURED: "سرویس بازار برای دریافت فرمان مدیریتی پیکربندی نشده است. تغییری انجام نشد.",
  REASON_REQUIRED: "ثبت دلیل (۳ تا ۲۰۰۰ نویسه) الزامی است.",
  VALIDATION: "اطلاعات واردشده معتبر نیست.",
  NOT_FOUND: "موردی یافت نشد.",
  NOT_CANCELLABLE: "این فرصت در وضعیت فعلی قابل لغو نیست.",
  NOT_PENDING_APPROVAL: "این فرصت در انتظار تأیید نیست.",
  SELF_APPROVAL_FORBIDDEN: "ثبت‌کننده‌ی فرصت نمی‌تواند آن را تأیید کند.",
  ALREADY_DECIDED: "شما پیش‌تر درباره‌ی این درخواست تصمیم ثبت کرده‌اید.",
  LEAD_TIME_TOO_SHORT: "فاصله‌ی زمانی لازم تا شروع رقابت رعایت نشده است.",
  DAILY_LIMIT_REACHED: "سقف انتشار روزانه‌ی این برگزارکننده پر شده است.",
  CONFIG_UNAVAILABLE: "پیکربندی لازم در دسترس نیست. تغییری انجام نشد.",
  OFFER_NOT_ACTIVE: "این پیشنهاد دیگر در رقابت نیست.",
  COMPETITION_NOT_OPEN: "رقابت باز نیست؛ ابطال پس از پایان از این مسیر ممکن نیست.",
};

/** Message for a failed request: a known stable code in Persian, otherwise a general line with the status. */
export function marketErrorLabel(code: unknown, status: number): string {
  if (typeof code === "string" && ERROR_LABELS[code]) return ERROR_LABELS[code];
  return `انجام درخواست ممکن نشد (${status}). تغییری انجام نشد.`;
}

export function labelOf(map: Record<string, string>, value: string | null | undefined): string {
  if (!value) return "—";
  return map[value] ?? value;
}

const TS = new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
  dateStyle: "medium",
  timeStyle: "medium",
  timeZone: "Asia/Tehran",
});

/** Tehran time in the Persian calendar, to the second. */
export function marketTs(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "—" : TS.format(date);
}

/** Reason codes the competition service records for releases, holds and no-winner outcomes. */
export const MARKET_REASON_LABELS: Record<string, string> = {
  declined_by_participant: "انصراف شرکت‌کننده",
  response_deadline_expired: "پایان مهلت پاسخ",
  signature_deadline_expired: "پایان مهلت امضا",
  deadline_expired: "پایان مهلت",
  reserves_exhausted: "ذخیره‌ای باقی نمانده",
  no_winner: "بدون برنده",
  minimum_total_not_met_after_reserves: "حداقل مجموع تخصیص پس از ذخیره‌ها تأمین نشد",
  tariff_configuration_unavailable: "پیکربندی تعرفه در دسترس نیست",
  tariff_configuration_invalid: "پیکربندی تعرفه نامعتبر است",
  tiered_tariff_inputs_unavailable: "ورودی‌های تعرفه‌ی پلکانی در دسترس نیست",
  fee_fx_rate_unavailable: "نرخ تبدیل کارمزد در دسترس نیست",
  deadline_configuration_unavailable: "پیکربندی مهلت‌ها در دسترس نیست",
};

const FA_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

/**
 * Display form of an exact decimal string: Persian digits and grouped thousands.
 * Works on the string itself, so no value is rounded or passed through a float.
 */
export function marketNumber(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const text = String(value);
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) return text;
  const [, sign, whole, fraction] = match;
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, "٬");
  const fa = (s: string) => s.replace(/\d/g, (d) => FA_DIGITS[Number(d)]);
  return `${sign ? "−" : ""}${fa(grouped)}${fraction ? `٫${fa(fraction)}` : ""}`;
}

/**
 * A score for reading: at most two decimal places, rounded half up on the exact decimal
 * string (owner decision, TASK 14J). Ranking always uses the exact value in the service.
 */
export function marketScore(value: string | null | undefined): string {
  if (!value) return "—";
  // Scores are bounded by the weights (0 to 100), so hundredths fit a safe integer exactly.
  const match = /^(\d{1,12})\.(\d{2})(\d)\d*$/.exec(value);
  if (!match) return marketNumber(value);
  const scaled = String(Number(match[1] + match[2]) + (match[3] >= "5" ? 1 : 0)).padStart(3, "0");
  const fraction = scaled.slice(-2).replace(/0+$/, "");
  return marketNumber(fraction ? `${scaled.slice(0, -2)}.${fraction}` : scaled.slice(0, -2));
}

/** Short form of an identifier for dense tables; the full value stays in the title and the link. */
export function shortId(id: string): string {
  return id.length > 8 ? id.slice(0, 8) : id;
}
