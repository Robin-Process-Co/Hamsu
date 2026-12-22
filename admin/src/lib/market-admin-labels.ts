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
