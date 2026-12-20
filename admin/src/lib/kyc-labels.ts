/** Persian Admin labels for stored KYC values. Unknown values are shown as stored. */
export const KYC_KIND_LABELS: Record<string, string> = {
  iranian_individual_kyc: "احراز هویت فرد ایرانی",
  non_iranian_identity: "هویت فرد غیرایرانی",
  non_iranian_mobile: "موبایل فرد غیرایرانی",
  company_kyb: "احراز شرکت",
  ceo_kyc: "احراز مدیرعامل",
  authority: "اختیار امضا",
};

export const KYC_STATUS_LABELS: Record<string, string> = {
  not_started: "شروع نشده",
  in_progress: "در جریان",
  under_review: "در بررسی",
  correction_required: "نیاز به اصلاح",
  approved: "تأیید شده",
  rejected: "رد شده",
  technical_failure: "خطای فنی",
};

export const KYC_CHECK_LABELS: Record<string, string> = {
  national_id_mobile_ownership: "تطبیق مالکیت موبایل و کد ملی",
  sms_access: "تأیید دسترسی به موبایل",
  visual_kyc: "احراز هویت تصویری",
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

export function label(map: Record<string, string>, value: string | null | undefined): string {
  if (!value) return "—";
  return map[value] ?? value;
}

export function formatAdminTs(iso: string): string {
  try {
    return new Intl.DateTimeFormat("fa-IR", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Tehran",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}
