import { formatAdminDateTime } from "./admin-date";

/**
 * Persian Admin labels for stored KYC values. A value outside the documented set is never shown
 * as a translated or successful result: {@link unknownValue} marks it as unrecognised and keeps
 * the stored machine value visible for investigation.
 */
export const KYC_KIND_LABELS: Record<string, string> = {
  iranian_individual_kyc: "احراز هویت فرد ایرانی",
  non_iranian_identity: "هویت فرد غیرایرانی",
  non_iranian_mobile: "موبایل فرد غیرایرانی",
  company_kyb: "احراز شرکت",
  ceo_kyc: "احراز مدیرعامل",
  authority: "اختیار امضا",
};

/** Kinds whose approval takes two different operators, unless the viewer approves alone (D-352). */
export const TWO_APPROVER_KINDS: ReadonlySet<string> = new Set(["company_kyb", "ceo_kyc", "authority"]);

export const KYC_STATUS_LABELS: Record<string, string> = {
  not_started: "شروع نشده",
  in_progress: "در جریان",
  under_review: "در بررسی",
  correction_required: "نیاز به اصلاح",
  approved: "تأیید شده",
  rejected: "رد شده",
  technical_failure: "خطای فنی",
  closed: "بسته شده با اصلاح نوع حساب",
};

export const KYC_CHECK_LABELS: Record<string, string> = {
  national_id_mobile_ownership: "تطبیق مالکیت موبایل و کد ملی",
  sms_access: "تأیید دسترسی به موبایل",
  visual_kyc: "احراز هویت تصویری",
  national_identity: "تطبیق کد ملی و تاریخ تولد (فینوتک)",
  company_info: "اطلاعات شرکت",
  ceo_relationship: "ارتباط مدیرعامل",
  signing_authority: "اختیار امضا",
  company_registration: "اطلاعات ثبتی شرکت (فینوتک)",
  ceo_board_listing: "حضور مدیرعامل در اعضای هیئت‌مدیره (فینوتک)",
  ceo_member_match: "تطبیق عضویت مدیرعامل با شناسه ملی شرکت (فینوتک)",
  authorized_signatory_listing: "حضور در فهرست صاحبان امضای مجاز (فینوتک)",
  support_identity_review: "بررسی هویت توسط پشتیبانی",
  support_mobile_review: "بررسی موبایل توسط پشتیبانی",
};

export const KYC_RESULT_LABELS: Record<string, string> = {
  pending: "در انتظار",
  matched: "مطابق",
  mismatched: "نامطابق",
  passed: "تأیید شده",
  failed: "ناموفق",
  indeterminate: "نامشخص",
  technical_failure: "خطای فنی",
  approved: "تأیید",
  rejected: "رد",
  under_review: "در بررسی",
};

export const KYC_ACTION_LABELS: Record<string, string> = {
  approve: "تأیید نهایی",
  reject: "رد نهایی",
  request_missing_info: "درخواست تکمیل اطلاعات",
  status_change: "تغییر وضعیت",
};

/** Entries of the case history that change the representative or the evidence, not the status of the case. */
export const KYC_EVENT_LABELS: Record<string, string> = {
  first_approval: "تأیید نخست",
  first_activation_approval: "تأیید نخستِ فعال شدن نماینده",
  representative_activated: "فعال شدن نماینده",
  representative_superseded: "پایان نمایندگی با تأیید نمایندهٔ تازه",
  representative_deactivated: "غیرفعال شدن نماینده",
  new_video_requested: "درخواست ویدئوی تازه",
  identity_inquiry_repeated: "تکرار استعلام هویت",
};

/** What the registry says about the person in the identification inquiry (D-344). */
export const LIFE_STATUS_LABELS: Record<string, string> = {
  alive: "در قید حیات",
  deceased: "فوت‌شده",
  unrecognized: "نامشخص",
};

/** Marks a stored value that has no documented label; the machine value stays visible. */
export function unknownValue(value: string): string {
  return `مقدار ناشناخته (${value})`;
}

export function label(map: Record<string, string>, value: string | null | undefined): string {
  if (!value) return "—";
  return Object.prototype.hasOwnProperty.call(map, value) ? map[value] : unknownValue(value);
}

/**
 * Visual KYC scores are provider numbers (`visual_kyc_result`, NUMERIC). They are shown exactly as
 * returned, with no threshold or verdict (D-119). Anything that is not a plain decimal is marked
 * as unrecognised instead of being presented as a score.
 */
export function providerScore(value: string | null | undefined): string {
  if (value == null || value === "") return "—";
  return /^-?\d+(\.\d+)?$/.test(value) ? value : unknownValue(value);
}

/**
 * `printLiveness` / `replayLiveness` are provider strings stored as returned. No value set is
 * documented, so none is translated; the text says so rather than implying a pass or fail.
 */
export function providerText(value: string | null | undefined): string {
  if (value == null || value === "") return "—";
  return `مقدار گزارش‌شدهٔ ارائه‌دهنده: ${value}`;
}

/** Kept for KYC pages; see {@link formatAdminDateTime}. */
export function formatAdminTs(iso: string): string {
  return formatAdminDateTime(iso);
}

