import { PANEL_OUTCOME_UNKNOWN } from "./panel-write";

/**
 * Persian Admin labels for stored account, organization and support values.
 *
 * Value sets follow Docs/data-models.md and the identity-service CHECK constraints. A value
 * without a label is marked as unrecognised (never as a known or successful state) and its
 * stored machine value stays visible, so a new backend value is not hidden.
 */
import { KYC_KIND_LABELS, KYC_STATUS_LABELS, KYC_CHECK_LABELS, KYC_RESULT_LABELS, KYC_ACTION_LABELS, unknownValue } from "./kyc-labels";

export type LabelMap = Record<string, string>;

export const ACCOUNT_CATEGORY_LABELS: LabelMap = {
  iranian_individual: "فرد ایرانی",
  non_iranian_individual: "فرد غیرایرانی",
  legal_entity_operator: "اپراتور شخص حقوقی",
};

export const REGISTRATION_LIFECYCLE_LABELS: LabelMap = {
  pending_email: "در انتظار تأیید ایمیل",
  pending_password: "در انتظار تعیین رمز عبور",
  active_restricted: "فعال با دسترسی محدود",
  active: "فعال",
  deactivated_incomplete: "غیرفعال‌شده (ثبت‌نام ناقص)",
};

export const ACCOUNT_STATUS_LABELS: LabelMap = {
  active: "فعال",
  disabled: "غیرفعال",
  pending: "در انتظار",
};

export const MOBILE_OWNERSHIP_LABELS: LabelMap = {
  not_checked: "بررسی نشده",
  not_recorded: "ثبت نشده",
  matched: "مطابق",
  mismatched: "نامطابق",
  indeterminate: "نامشخص",
  technical_failure: "خطای فنی",
};

/** Organization status (`active` | `disabled` | `pending`) and stored KYB status (verification results). */
export const ORGANIZATION_STATUS_LABELS: LabelMap = {
  pending: "در انتظار",
  active: "فعال",
  disabled: "غیرفعال",
  ...KYC_STATUS_LABELS,
};

export const MEMBERSHIP_STATUS_LABELS: LabelMap = {
  active: "فعال",
  inactive: "غیرفعال",
};

export const CEO_LINK_STATUS_LABELS: LabelMap = {
  pending: "در انتظار",
  established: "برقرار",
  rejected: "رد شده",
  superseded: "جایگزین شده",
};

export const AUTHORITY_STATUS_LABELS: LabelMap = {
  pending: "در انتظار",
  active: "فعال",
  rejected: "رد شده",
  superseded: "پایان‌یافته",
};

export const SIGNING_AUTHORITY_LABELS: LabelMap = {
  not_established: "احراز نشده",
  pending: "در انتظار",
  established: "احراز شده",
  rejected: "رد شده",
};

export const SUPPORT_TICKET_TYPE_LABELS: LabelMap = {
  email_replace: "جایگزینی ایمیل",
  method_reset_assist: "کمک به بازنشانی روش ورود",
  incomplete_registration_deactivation: "غیرفعال‌سازی ثبت‌نام ناقص",
  duplicate_identifier_conflict: "تعارض شناسهٔ تکراری",
  passport_association: "اتصال گذرنامه",
  foreign_verification: "احراز هویت فرد غیرایرانی",
};

export const SUPPORT_TICKET_STATUS_LABELS: LabelMap = {
  open: "باز",
  under_review: "در حال بررسی",
  resolved: "حل‌شده",
  rejected: "رد شده",
};

export const KYC_CASE_STATUS_FILTER_LABELS: LabelMap = { no_case: "بدون پرونده", ...KYC_STATUS_LABELS };

export { KYC_KIND_LABELS, KYC_STATUS_LABELS, KYC_CHECK_LABELS, KYC_RESULT_LABELS, KYC_ACTION_LABELS, unknownValue };

/**
 * Label for a stored value: "ثبت نشده" when empty, Yes/No for booleans, the label, or — for a value
 * outside the map — an "unrecognised" marker that keeps the machine value visible. With no map the
 * value is free text (a name or number) and is shown as stored.
 */
export function adminLabel(map: LabelMap | null, value: unknown): string {
  if (value === null || value === undefined || value === "") return "ثبت نشده";
  if (typeof value === "boolean") return value ? "بله" : "خیر";
  const text = String(value);
  if (!map) return text;
  return Object.prototype.hasOwnProperty.call(map, text) ? map[text] : unknownValue(text);
}

/** Audit-history section of the party detail responses (`parties-directory.ts`). */
export type AuditHistorySection = { available?: boolean; reason?: string; source?: string } | null | undefined;

/**
 * Persian notice for the audit-history panel. The BFF sends a fixed English reason when the
 * actor lacks `audit:view`; it is mapped here, and any other reason is replaced by a neutral
 * notice so backend text never reaches the page. When access is granted the response carries
 * only the source (no entries are listed on these pages yet), so the notice says exactly that
 * instead of implying that no history exists.
 */
export function auditHistoryNotice(audit: AuditHistorySection): string {
  if (!audit || audit.available !== true) {
    return audit?.reason === "audit:view required"
      ? "برای دیدن سابقهٔ ممیزی، مجوز «مشاهدهٔ سابقهٔ ممیزی» لازم است."
      : "سابقهٔ ممیزی در دسترس نیست.";
  }
  return "دسترسی به سابقهٔ ممیزی تأیید شد، اما فهرست رویدادهای آن هنوز در این صفحه نمایش داده نمی‌شود.";
}

/**
 * Persian names for the keys the permissions page can grant (`GRANTABLE_PERMISSION_KEYS`). The
 * key itself stays visible as secondary text. Catalog keys follow Docs/rbac.md §15 (D-149).
 */
export const PERMISSION_LABELS: LabelMap = {
  "smtp:manage": "مدیریت تنظیمات ایمیل",
  "registration_email_delivery:view": "مشاهدهٔ گزارش ارسال ایمیل",
  "finnotech:manage": "مدیریت تنظیمات فینوتک",
  "identity:users:view": "مشاهدهٔ کاربران",
  "identity:organizations:view": "مشاهدهٔ شرکت‌ها",
  "kyc:queue:view": "مشاهدهٔ پرونده‌های احراز هویت",
  "kyc:preliminary:review": "بررسی اولیهٔ پرونده‌ها",
  "kyc:decide": "تصمیم نهایی پرونده‌های احراز هویت",
  "catalog:view": "مشاهدهٔ کاتالوگ محصول",
  "catalog:manage": "مدیریت کاتالوگ محصول",
  "catalog:publish": "انتشار قالب مشخصات فنی",
  "opportunity_document:review": "بررسی اسناد فرصت",
  "config:view": "مشاهدهٔ پیکربندی عملیاتی",
  "config:manage": "تهیهٔ پیش‌نویس پیکربندی",
  "config:approve": "تأیید پیش‌نویس پیکربندی",
  "config:publish": "انتشار پیکربندی",
  "legal_text:view": "دیدن متن‌های حقوقی",
  "legal_text:manage": "نوشتن پیش‌نویس متن‌های حقوقی",
  "legal_text:publish": "انتشار متن‌های حقوقی",
  "kyc:evidence_policy:prepare": "تهیهٔ سیاست مدارک هویتی خارجی",
  "kyc:evidence_policy:approve": "تأیید سیاست مدارک هویتی خارجی",
  "communications:view": "دیدن ارتباطات",
  "communications:recipients_manage": "مدیریت گیرندگان",
  "communications:templates_manage": "نگارش قالب‌ها",
  "communications:templates_publish": "انتشار قالب‌ها",
  "communications:channels_manage": "مدیریت مسیر کانال‌ها",
  "communications:delivery_view": "دیدن پایش تحویل",
  "communications:delivery_retry": "ارسال دوباره",
  "support:view": "دیدن تیکت‌ها",
  "support:handle": "رسیدگی به تیکت‌ها",
  "support:assign": "ارجاع تیکت‌ها",
  "support:manage": "مدیریت پشتیبانی",
  "support:reports_view": "دیدن گزارش پشتیبانی",
  "confirmation_disruption:report": "ثبت اختلال سامانه یا پیامک",
  "confirmation_disruption:validate": "تأیید اختلال ثبت‌شده",
};

/**
 * Persian explanations for the error codes of `/api/rbac/grants`. They state why the request was
 * refused and what the operator can do; the rule itself is never relaxed by the message.
 */
export const GRANT_ERROR_MESSAGES: LabelMap = {
  CANNOT_GRANT_SELF:
    "اعطای مجوز به حساب خودتان مجاز نیست. مجوزها فقط به حساب ادمین دیگری اعطا می‌شوند تا هیچ‌کس دسترسی خود را افزایش ندهد.",
  USER_NOT_FOUND: "حساب ادمینی با این نام کاربری در سامانهٔ هویت ادمین پیدا نشد.",
  ACCOUNT_DISABLED: "حساب گیرنده غیرفعال است. مجوزی اعطا نشد.",
  ORIGIN_REJECTED: "درخواست از نشانی پنل ادمین فرستاده نشده بود و اجرا نشد. صفحه را تازه کنید و دوباره تلاش کنید.",
  GRANTEE_REQUIRED: "نام کاربری حساب ادمین گیرنده را وارد کنید.",
  PERMISSION_NOT_GRANTABLE: "این مجوز از این صفحه قابل اعطا نیست.",
  GRANT_ALREADY_ACTIVE: "این مجوز هم‌اکنون برای این حساب فعال است.",
  FORBIDDEN_GRANT_ADMIN: "فقط مدیر ارشد می‌تواند مجوز اعطا یا لغو کند.",
  FORBIDDEN: "فقط مدیر ارشد به مدیریت مجوزها دسترسی دارد.",
  SETUP_INCOMPLETE: "ابتدا راه‌اندازی حساب ادمین را کامل کنید.",
  UNAUTHORIZED: "نشست ادمین معتبر نیست. دوباره وارد شوید.",
  GRANT_ID_REQUIRED: "مجوز موردنظر برای لغو مشخص نشده است.",
  GRANT_NOT_FOUND: "این مجوز پیدا نشد یا پیش‌تر لغو شده است.",
  IDENTITY_UNAVAILABLE: "سامانهٔ هویت پاسخ نداد و درخواست اجرا نشد. کمی بعد دوباره تلاش کنید.",
  COMMAND_OUTCOME_UNKNOWN: PANEL_OUTCOME_UNKNOWN,
};

/** Persian message for a grants API error; unknown codes fall back to the given generic text. */
export function grantErrorMessage(code: unknown, fallback: string): string {
  return typeof code === "string" && GRANT_ERROR_MESSAGES[code] ? GRANT_ERROR_MESSAGES[code] : fallback;
}

