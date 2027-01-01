import { refusalMessage } from "./command-outcome";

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

/** Status of an active competition, as the monitoring read of competition-service states it. */
export const COMPETITION_STATUS_LABELS: Record<string, string> = {
  scheduled: "هنوز شروع نشده",
  open: "در جریان",
  ended: "پایان مهلت، در انتظار نتیجه",
};
export const COMPETITION_STATUS_TONES: Record<string, "good" | "wait"> = { scheduled: "wait", open: "good", ended: "wait" };

/** Status as shown. `paused` (D-242) comes with the status "open"; absent means not paused. */
export function competitionStatus(item: { status: string; paused?: boolean }): { label: string; tone: "good" | "wait" | "unsure"; paused: boolean } {
  if (item.status === "open" && item.paused === true) return { label: "متوقف موقت", tone: "wait", paused: true };
  return { label: labelOf(COMPETITION_STATUS_LABELS, item.status), tone: COMPETITION_STATUS_TONES[item.status] ?? "unsure", paused: false };
}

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

/** Canonical terms (Decision D-179). A withdrawn payment confirmation is an event, not a status. */
export const INVOICE_STATUS_LABELS: Record<string, string> = {
  issued: "صادرشده",
  debt_posted: "بدهی ثبت‌شده",
  partially_paid: "پرداخت جزئی", // only names a historical row; partial payment is not offered anywhere
  settled: "تسویه‌شده",
  voided: "ابطال‌شده",
};

const ERROR_LABELS: Record<string, string> = {
  PERMISSION_KEY_NOT_APPROVED: "برای این عملیات هنوز مجوزی در کاتالوگ دسترسی تصویب نشده است. تا زمان تصویب، برای همه غیرفعال می‌ماند.",
  FORBIDDEN: "مجوز این عملیات برای حساب شما ثبت نشده است.",
  TEMPLATE_AUTHOR_CANNOT_PUBLISH: "شما این نسخه را ایجاد یا ویرایش کرده‌اید. انتشار آن باید به دست کاربر دیگری با مجوز انتشار انجام شود.",
  PERMISSION_LOOKUP_FAILED: "بررسی مجوز ممکن نشد. تغییری انجام نشد.",
  OPERATOR_TOKEN_INVALID: "نشست شما معتبر نیست. دوباره وارد شوید.",
  OPERATOR_MISMATCH: "درخواست با هویت حساب شما مطابقت ندارد و انجام نشد.",
  OPERATOR_TOKEN_REPLAYED: "این درخواست قبلاً ارسال شده است. صفحه را تازه کنید.",
  SIGNING_KEYS_STALE: "انجام عملیات‌های مدیریتی موقتاً ممکن نیست. با مدیر سامانه تماس بگیرید.",
  COMMAND_CLIENT_REJECTED: "درخواست از سرویس مجاز ارسال نشده است.",
  MARKET_COMMAND_UNAVAILABLE: "ارتباط با سرویس بازار برقرار نیست. تغییری انجام نشد.",
  COMMAND_OUTCOME_UNKNOWN: "پاسخ سرویس دریافت نشد و ممکن است عملیات انجام شده باشد. پیش از تکرار، وضعیت فعلی را بررسی کنید.",
  MARKET_COMMAND_UNCONFIGURED: "سرویس بازار برای دریافت فرمان مدیریتی پیکربندی نشده است. تغییری انجام نشد.",
  ADMIN_COMMAND_UNCONFIGURED: "سرویس مقصد برای دریافت فرمان مدیریتی پیکربندی نشده است. تغییری انجام نشد.",
  REASON_REQUIRED: "ثبت دلیل (۳ تا ۲۰۰۰ نویسه) الزامی است.",
  VALIDATION: "اطلاعات واردشده معتبر نیست.",
  NOT_FOUND: "موردی یافت نشد.",
  NOT_CANCELLABLE: "این فرصت در وضعیت فعلی قابل لغو نیست.",
  NOT_PENDING_APPROVAL: "این فرصت در انتظار تأیید نیست.",
  SELF_APPROVAL_FORBIDDEN: "ثبت‌کننده‌ی فرصت نمی‌تواند آن را تأیید کند.",
  SYNTHETIC_ACCOUNT_REQUIRED: "این فرصت را حساب آزمایشی جاری نساخته است. اینجا فقط دربارهٔ فرصت حساب‌های آزمایشی تصمیم ثبت می‌شود. چیزی ثبت نشد.",
  SYNTHETIC_STANDING_UNAVAILABLE: "اکنون نمی‌شود بررسی کرد که این فرصت را حساب آزمایشی ساخته است. تصمیم ثبت نشد. کمی بعد دوباره تلاش کنید.",
  ALREADY_DECIDED: "شما پیش‌تر درباره‌ی این درخواست تصمیم ثبت کرده‌اید.",
  START_TIME_NO_LONGER_VALID: "زمان شروع گذشته یا فاصله‌ی لازم تا آن رعایت نشده است. پیش از تأیید، برگزارکننده باید زمان شروع را اصلاح کند.",
  OUTSIDE_OPERATING_HOURS: "زمان این رقابت بیرون از ساعت‌های مجاز برگزاری است. تأیید ثبت نشد و فرصت در انتظار تأیید ماند. برای اصلاح زمان، درخواست را با ذکر دلیل رد کنید تا به برگزارکننده بازگردد.",
  COMPETITION_ENDS_AFTER_DELIVERY_START: "رقابت پس از تاریخ شروع تحویل تمام می‌شود. تأیید ثبت نشد و فرصت در انتظار تأیید ماند. برای اصلاح، درخواست را با ذکر دلیل رد کنید تا به برگزارکننده بازگردد.",
  DAILY_PUBLICATION_LIMIT_REACHED: "سقف انتشار روزانه‌ی این برگزارکننده پر شده است.",
  QUANTITIES_NOT_MULTIPLES_OF_STEP: "یکی از مقادیر این فرصت (مقدار کل، کمترین مقدار پیشنهاد، حداقل هر برنده یا حداقل تخصیص کل) مضرب کامل گام مقدار نیست. تأیید ثبت نشد و فرصت در انتظار تأیید ماند. مقدارها گرد نمی‌شوند؛ برای اصلاح، درخواست را با ذکر دلیل رد کنید تا به برگزارکننده بازگردد.",
  MINIMUM_PER_WINNER_NOT_MINIMUM_OFFER: "در قواعد فعلی رقابت، «حداقل هر برنده» باید با «کمترین مقدار پیشنهاد» برابر باشد. تأیید ثبت نشد و فرصت در انتظار تأیید ماند. برای اصلاح، درخواست را با ذکر دلیل رد کنید تا به برگزارکننده بازگردد.",
  NOTE_REQUIRED: "یادداشت (۳ تا ۲۰۰۰ نویسه) را بنویسید.",
  EXTENSION_HOURS_INVALID: "این مدت از بیشینهٔ مجاز بیشتر است و تمدید ثبت نشد. مدت کوتاه‌تری انتخاب کنید.",
  REVIEW_NOT_OPEN: "این پرونده دیگر در حال بررسی نیست و چیزی ثبت نشد. وضعیت تازه را ببینید.",
  REVIEW_ALREADY_EXTENDED: "مهلت این پرونده پیش‌تر یک بار تمدید شده است و تمدید دوم ثبت نشد.",
  REVIEW_LIMIT_PASSED: "سقف زمان بررسی گذشته است و تمدید ثبت نشد.",
  CONFIRMATION_NOT_AVAILABLE: "اکنون کد تأیید فرستاده نمی‌شود، پس مهلت تازه‌ای هم شروع نمی‌شود. تمدید ثبت نشد.",
  CONFIGURATION_UNAVAILABLE: "یکی از تنظیم‌های لازم منتشر نشده است. درخواست ثبت نشد.",
  CONFIGURATION_INVALID: "مقدار یکی از تنظیم‌های لازم درست نیست. درخواست ثبت نشد.",
  CONFIG_UNAVAILABLE: "پیکربندی لازم در دسترس نیست. تغییری انجام نشد.",
  VALIDATION_FAILED: "اطلاعات واردشده معتبر نیست. موارد فرم را بازبینی کنید.",
  VERSION_CONFLICT: "این مورد هم‌زمان توسط کاربر دیگری تغییر کرده است. صفحه را دوباره بارگذاری کنید.",
  ROW_VERSION_REQUIRED: "نسخه‌ی رکورد ارسال نشده است. صفحه را دوباره بارگذاری کنید.",
  ALREADY_EXISTS: "موردی با همین کد از قبل وجود دارد.",
  PRODUCT_ALREADY_EXISTS: "محصولی با همین نام (فارسی یا انگلیسی)، گرید و مرجع استاندارد در این دسته ثبت شده است. محصول غیرفعال هم به حساب می‌آید؛ آن را در فهرست همین دسته پیدا کنید.",
  NO_DRAFT_TEMPLATE: "پیش‌نویسی برای انتشار وجود ندارد.",
  DOCUMENTS_NOT_REVIEWED: "تا وقتی همه‌ی اسناد پیوست بازبینی و تأیید نشده‌اند، انتشار قابل تأیید نیست.",
  DOCUMENT_QUARANTINED: "این فایل هنوز از پویش ضدویروس عبور نکرده و در قرنطینه است.",
  DOCUMENT_STORAGE_UNAVAILABLE: "ذخیره‌سازی اسناد در دسترس نیست. فایلی ارائه نشد.",
  OFFER_NOT_ACTIVE: "این پیشنهاد دیگر در رقابت نیست.",
  FINANCIAL_COMMAND_DISABLED: "این بخش مالی روی این سرور هنوز راه‌اندازی نشده است.",
  SUPER_ADMIN_ONLY: "این بخش فقط برای مدیر ارشد است.",
  RELEASE_CAUSE_INVALID: "علت انتخاب‌شده معتبر نیست.",
  EXPECTED_CAUSE_REQUIRED: "علت قبلی این تخصیص همراه درخواست فرستاده نشد. صفحه را دوباره بارگذاری کنید.",
  EVIDENCE_REFERENCE_INVALID: "نشانی مدرک معتبر نیست (۱ تا ۵۰۰ نویسه).",
  EVIDENCE_REFERENCE_REQUIRED: "برای این علت، نشانی مدرک لازم است.",
  ALLOCATION_NOT_RELEASED: "این تخصیص آزاد نشده است. علتی ثبت نشد.",
  RELEASE_CAUSE_NOT_APPLICABLE: "این تخصیص کارمزد معلقی ندارد. علتی ثبت نشد.",
  RELEASE_CAUSE_FINAL: "کارمزد شرکت‌کننده برای این تخصیص پیش‌تر صورتحساب شده یا بسته شده است. علتی ثبت نشد.",
  RELEASE_CAUSE_CHANGED: "هم‌زمان علت دیگری برای این تخصیص ثبت شده است و درخواست شما ثبت نشد. سابقهٔ تازه را ببینید و دوباره تصمیم بگیرید.",
  COMPETITION_FROZEN: "رقابت موقتاً متوقف است. این درخواست انجام نشد.",
  COMPETITION_NOT_OPEN: "رقابت باز نیست؛ ابطال پس از پایان از این مسیر ممکن نیست.",
};

/** Message for a failed request: a known stable code in Persian, otherwise a general line with the status. */
export function marketErrorLabel(code: unknown, status: number): string {
  if (typeof code === "string" && ERROR_LABELS[code]) return ERROR_LABELS[code];
  if (status === 0 || status >= 500) return ERROR_LABELS.COMMAND_OUTCOME_UNKNOWN;
  return refusalMessage(status) ?? `درخواست پذیرفته نشد (${status}).`;
}

/** Message for a failed read. It never says anything about a change: a read makes none. */
export function marketReadErrorLabel(code: string | null, status: number): string {
  if (code === "FINANCIAL_COMMAND_DISABLED") return ERROR_LABELS[code];
  if (status === 0 || status >= 500 || !(code && ERROR_LABELS[code])) return `خواندن اطلاعات ممکن نشد${status ? ` (${status})` : ""}. صفحه را دوباره بارگذاری کنید.`;
  return ERROR_LABELS[code];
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
export const OPPORTUNITY_STATE_TONES: Record<string, "good" | "bad" | "wait" | "unsure"> = {
  Published: "good", Active: "good", "Closed, allocated": "good", "Closed, no winner": "bad", Cancelled: "bad",
};
export const MARKET_REASON_LABELS: Record<string, string> = {
  declined_by_participant: "انصراف شرکت‌کننده",
  response_deadline_expired: "پایان مهلت پاسخ",
  signature_deadline_expired: "پایان مهلت پس از تأیید شرکت‌کننده",
  deadline_expired: "پایان مهلت",
  reserves_exhausted: "ذخیره‌ای باقی نمانده",
  no_winner: "بدون برنده",
  frozen_at_original_end: "رقابت در زمان پایان متوقف به شمار می‌آمد",
  minimum_total_not_met_after_reserves: "حداقل مجموع تخصیص پس از ذخیره‌ها تأمین نشد",
  tariff_configuration_unavailable: "پیکربندی تعرفه در دسترس نیست",
  tariff_configuration_invalid: "پیکربندی تعرفه نامعتبر است",
  tiered_tariff_inputs_unavailable: "ورودی‌های تعرفه‌ی پلکانی در دسترس نیست",
  tiered_ledger_history_incomplete: "سابقه‌ی حجم تسویه‌شده هنوز تأیید و وارد نشده است",
  tiered_ledger_incomplete: "دفتر حجم تسویه‌شده‌ی این طرف معامله کامل نیست",
  tiered_ledger_inconsistent: "دفتر حجم تسویه‌شده ناسازگار است",
  tiered_trading_party_identity_unconfirmed: "هویت پایدار طرف معامله هنوز تأیید نشده است",
  fee_fx_rate_unavailable: "نرخ تبدیل کارمزد در دسترس نیست",
  deadline_configuration_unavailable: "پیکربندی مهلت‌ها در دسترس نیست",
  fee_conditions_not_bound: "شرایط کارمزد هنگام انتشار ثبت نشده است",
  "activation_refused:fee_conditions_not_bound": "رقابت آغاز نشد، چون شرایط کارمزد هنگام انتشار ثبت نشده است",
  "activation_refused:end_time_passed": "رقابت آغاز نشد، چون زمان پایان آن گذشته بود",
  "remainder_not_published:inherited_minimum_exceeds_remaining_quantity": "باقی‌مانده منتشر نشد، چون از حداقل مقدار فرصت کمتر است",
  "remainder_not_published:remaining_quantity_off_grid": "باقی‌مانده منتشر نشد، چون با گام مقدار هم‌خوان نیست",
  "remainder_not_published:parent_conditions_not_bound": "باقی‌مانده منتشر نشد، چون شرایط فرصت مادر هنگام انتشار ثبت نشده است",
  "remainder_not_published:would_end_after_delivery_start": "باقی‌مانده منتشر نشد، چون پایان رقابت آن پس از آغاز تحویل می‌شد",
  "remainder_pending:configuration_unavailable": "انتشار باقی‌مانده منتظر پیکربندی است",
};
/** Decisions D-224 to D-227: who or what a cancellation is due to, as the service recorded it. */
export const CANCELLATION_CAUSE_LABELS: Record<string, string> = {
  organizer: "برگزارکننده",
  platform_failure: "اختلال سامانه",
  platform_maintenance: "نگهداری سامانه",
  verification_error: "خطای احراز هویت",
  identity_revocation: "لغو تأیید هویت",
  passport_expiry: "پایان اعتبار گذرنامه",
  other: "دلیل دیگر",
  unrecorded: "ثبت نشده",
};
export const QUOTA_RESTORATION_LABELS: Record<string, string> = {
  restored: "برگردانده شد",
  not_eligible: "مشمول بازگشت نیست",
  day_ended: "برگردانده نشد، چون روز سهمیه پایان یافته بود",
  not_consumed: "سهمیه‌ای مصرف نشده بود",
  unrecorded: "ثبت نشده",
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

/** Short form of an identifier for dense tables; the full value stays in the title and the link. */
export function shortId(id: string): string {
  return id.length > 8 ? id.slice(0, 8) : id;
}

export const DATA_TYPE_LABELS: Record<string, string> = {
  short_text: "متن کوتاه",
  long_text: "متن بلند",
  integer: "عدد صحیح",
  decimal: "عدد اعشاری",
  numeric_range: "بازه‌ی عددی",
  single_select: "انتخاب تکی",
  multi_select: "انتخاب چندتایی",
  boolean: "بله / خیر",
  date: "تاریخ",
  document_reference: "ارجاع به سند",
};

export const APPLICABILITY_LABELS: Record<string, string> = {
  organizer_specification: "مشخصات کالا (برگزارکننده)",
  participant_requirement: "الزام شرکت‌کننده",
};

export const VISIBILITY_LABELS: Record<string, string> = {
  public: "قابل مشاهده برای شرکت‌کنندگان",
  organizer_and_admin: "فقط برگزارکننده و ادمین",
};

export const TEMPLATE_STATUS_LABELS: Record<string, string> = {
  draft: "پیش‌نویس",
  published: "منتشرشده",
  retired: "بازنشسته",
};

export const SCAN_STATUS_LABELS: Record<string, string> = {
  pending: "در قرنطینه (در انتظار پویش)",
  failed: "در قرنطینه (پویش ناموفق)",
  clean: "پاک",
  infected: "آلوده",
};

export const REVIEW_STATUS_LABELS: Record<string, string> = {
  pending: "بازبینی‌نشده",
  approved: "تأییدشده",
  rejected: "ردشده",
};

export const PARTY_LABELS: Record<string, string> = { organizer: "برگزارکننده", participant: "شرکت‌کننده" };

export const CATALOG_ENTITY_LABELS: Record<string, string> = {
  category: "دسته",
  product: "محصول",
  template_version: "قالب مشخصات",
  units: "واحد",
  packaging: "بسته‌بندی",
  "delivery-bases": "مبنای تحویل",
};

export const CATALOG_ACTION_LABELS: Record<string, string> = {
  created: "ایجاد",
  updated: "ویرایش",
  draft_updated: "ذخیره‌ی پیش‌نویس",
  draft_created: "ایجاد پیش‌نویس",
  published: "انتشار",
  retired: "بازنشستگی",
};

/** File size in Persian digits with a binary unit. */
export function marketBytes(size: number): string {
  if (size >= 1048576) return `${marketNumber((size / 1048576).toFixed(1))} مگابایت`;
  if (size >= 1024) return `${marketNumber(Math.round(size / 1024))} کیلوبایت`;
  return `${marketNumber(size)} بایت`;
}
