/**
 * Persian Admin labels for stored account, organization and support values.
 *
 * Value sets follow Docs/data-models.md and the identity-service CHECK constraints. A value
 * without a label is shown as stored, so a new backend value is visible instead of hidden.
 */
import { KYC_KIND_LABELS, KYC_STATUS_LABELS, KYC_CHECK_LABELS, KYC_RESULT_LABELS, KYC_ACTION_LABELS } from "./kyc-labels";

export type LabelMap = Record<string, string>;

export const ACCOUNT_CATEGORY_LABELS: LabelMap = {
  iranian_individual: "فرد ایرانی",
  non_iranian_individual: "فرد غیرایرانی",
  legal_entity_operator: "اپراتور شخص حقوقی",
};

export const REGISTRATION_LIFECYCLE_LABELS: LabelMap = {
  pending_email: "در انتظار تأیید ایمیل",
  pending_password: "در انتظار تعیین رمز",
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

/** Organization status and stored KYB status (pending by default; aligned to verification results). */
export const ORGANIZATION_STATUS_LABELS: LabelMap = {
  pending: "در انتظار",
  active: "فعال",
  inactive: "غیرفعال",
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
  superseded: "جایگزین شده",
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

export { KYC_KIND_LABELS, KYC_STATUS_LABELS, KYC_CHECK_LABELS, KYC_RESULT_LABELS, KYC_ACTION_LABELS };

/** Label for a stored value: "ثبت نشده" when empty, Yes/No for booleans, the label, or the value as stored. */
export function adminLabel(map: LabelMap | null, value: unknown): string {
  if (value === null || value === undefined || value === "") return "ثبت نشده";
  if (typeof value === "boolean") return value ? "بله" : "خیر";
  const text = String(value);
  return map?.[text] ?? text;
}
