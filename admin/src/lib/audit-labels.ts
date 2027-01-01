/**
 * Words and groups for the records of `admin_panel_audit` (Decision D-071), shared by the search page
 * and its API. A code without a label stays visible as it was stored (audit-search.test.cjs requires
 * a label for every fixed code the panel writes).
 */
import type { LabelMap } from "./admin-labels";
import type { StatusTone } from "../components/ui/Status";

/** Groups of the filter, by the beginning of the action code. */
export const AUDIT_SECTIONS = {
  access: { label: "ورود و راه‌اندازی حساب", prefixes: ["admin.login", "admin.logout", "admin.setup.", "admin.recovery."] },
  permissions: { label: "مجوزها", prefixes: ["admin.permission."] },
  identity: { label: "کاربران و پرونده‌ها", prefixes: ["admin.kyc.", "admin.parties.", "admin.privacy.", "admin.category.", "admin.evidence_policy."] },
  legal: { label: "متن‌های حقوقی", prefixes: ["admin.legal."] },
  market: { label: "بازار و کاتالوگ", prefixes: ["admin.marketplace."] },
  finance: { label: "مالی", prefixes: ["admin.finance."] },
  config: { label: "پیکربندی عملیاتی", prefixes: ["admin.config."] },
  connections: { label: "ایمیل، پیامک و فینوتک", prefixes: ["admin.smtp.", "admin.magfa.", "admin.finnotech.", "admin.registration_email_delivery."] },
  audit: { label: "سوابق ممیزی", prefixes: ["admin.audit."] },
  monitoring: { label: "پایش سامانه", prefixes: ["admin.malware_scanner."] },
} as const;
export type AuditSection = keyof typeof AUDIT_SECTIONS;

export const AUDIT_STATUS_LABELS: LabelMap = {
  success: "انجام شد",
  denied: "پذیرفته نشد",
  failure: "ناموفق",
  incomplete: "نتیجه نامشخص",
  challenge: "در انتظار کد",
};
export const AUDIT_STATUS_TONES: Record<string, StatusTone> = { success: "good", denied: "bad", failure: "bad", incomplete: "unsure", challenge: "wait" };

/** Entries about an area instead of one record. Anything else is an identifier and is shown as stored. */
export const AUDIT_TARGET_LABELS: LabelMap = {
  audit_record: "سوابق ممیزی",
  user_account: "فهرست کاربران",
  organization: "فهرست شرکت‌ها",
  verification_case: "پرونده‌ها",
  legal_document: "متن‌های حقوقی",
  privacy_request: "درخواست‌های حریم خصوصی",
  category_correction: "درخواست‌های اصلاح نوع حساب",
  evidence_policy: "سیاست مدارک هویتی خارجی",
  test_account: "حساب‌های آزمایشی",
  config: "پیکربندی عملیاتی",
  marketplace: "بازار",
  dead_letter: "رویدادهای ناموفق",
  finance: "امور مالی",
  registration_email_delivery: "گزارش ارسال ایمیل",
  "smtp:default": "تنظیمات ایمیل",
  "magfa:default": "تنظیمات مگفا",
  "finnotech:default": "تنظیمات فینوتک",
};

/** Days back from now; `all` has no lower limit. */
export const AUDIT_RANGES = { "1": "۲۴ ساعت", "7": "۷ روز", "30": "۳۰ روز", all: "همه" } as const;
export type AuditRange = keyof typeof AUDIT_RANGES;

const ACTIONS: LabelMap = {
  "admin.login": "ورود به پنل",
  "admin.logout": "خروج از پنل",
  "admin.setup.password_change": "تعیین گذرواژهٔ مدیر",
  "admin.setup.totp_start": "شروع ثبت برنامهٔ کد ورود",
  "admin.setup.totp_verify": "تأیید برنامهٔ کد ورود",
  "admin.recovery.reset": "بازیابی حساب مدیر ارشد",
  "admin.permission.grant": "اعطای مجوز",
  "admin.permission.revoke": "لغو مجوز",
  "admin.permission.grant_ineffective": "مجوز ثبت‌شده بدون اثر",
  "admin.malware_scanner.view": "دیدن وضعیت اسکنر بدافزار",
  "admin.kyc.queue.list": "دیدن صف پرونده‌ها",
  "admin.kyc.approval_mode.view": "دیدن تنظیم تک‌نفره یا دونفرهٔ تأیید",
  "admin.kyc.approval_mode.change": "تغییر تنظیم تک‌نفره یا دونفرهٔ تأیید",
  "admin.kyc.test_account.view": "دیدن حساب‌های آزمایشی",
  "admin.kyc.test_account.add": "افزودن حساب آزمایشی",
  "admin.kyc.test_account.verify": "تأیید آزمایشی حساب",
  "admin.kyc.test_account.end": "پایان دادن به حساب آزمایشی",
  "admin.kyc.case.view": "دیدن پرونده",
  "admin.kyc.case.final_decision": "تصمیم نهایی پرونده",
  "admin.kyc.case.request_missing_information": "درخواست اصلاح از متقاضی",
  "admin.kyc.case.activate_representative": "بررسی دوبارهٔ فعال‌سازی نماینده",
  "admin.kyc.case.deactivate_representative": "غیرفعال کردن نماینده",
  "admin.kyc.case.request_new_video": "درخواست ویدئوی تازه",
  "admin.kyc.case.repeat_identity_inquiry": "تکرار استعلام هویت",
  "admin.privacy.list": "دیدن فهرست درخواست‌های حریم خصوصی",
  "admin.privacy.view": "دیدن درخواست حریم خصوصی",
  "admin.privacy.take": "شروع بررسی درخواست حریم خصوصی",
  "admin.privacy.answer": "پاسخ به درخواست حریم خصوصی",
  "admin.privacy.decline": "نپذیرفتن درخواست حریم خصوصی",
  "admin.category.list": "دیدن فهرست درخواست‌های اصلاح نوع حساب",
  "admin.category.view": "دیدن درخواست اصلاح نوع حساب",
  "admin.category.take": "شروع بررسی درخواست اصلاح نوع حساب",
  "admin.category.approve": "تأیید اصلاح نوع حساب",
  "admin.category.decline": "نپذیرفتن اصلاح نوع حساب",
  "admin.evidence_policy.list": "دیدن نسخه‌های سیاست مدارک خارجی",
  "admin.evidence_policy.view": "دیدن یک نسخهٔ سیاست مدارک خارجی",
  "admin.evidence_policy.prepare": "تهیهٔ نسخهٔ سیاست مدارک خارجی",
  "admin.evidence_policy.approve": "تأیید نسخهٔ سیاست مدارک خارجی",
  "admin.evidence_policy.retire": "پایان دادن به سیاست مدارک خارجی",
  "admin.legal.list": "دیدن فهرست متن‌های حقوقی",
  "admin.legal.versions": "دیدن نسخه‌های متن حقوقی",
  "admin.legal.text": "دیدن متن منتشرشده",
  "admin.legal.report": "دیدن آمار پذیرش متن‌ها",
  "admin.legal.draft": "دیدن پیش‌نویس متن حقوقی",
  "admin.legal.save": "ذخیرهٔ پیش‌نویس متن حقوقی",
  "admin.legal.submit": "ارسال متن حقوقی برای تأیید",
  "admin.legal.return": "برگرداندن متن حقوقی برای اصلاح",
  "admin.legal.publish": "انتشار متن حقوقی",
  "admin.legal.end_test_texts": "بستن ثبت‌نام آزمایشی",
  "admin.parties.users.list": "دیدن فهرست کاربران",
  "admin.parties.users.detail": "دیدن اطلاعات کاربر",
  "admin.parties.organizations.list": "دیدن فهرست شرکت‌ها",
  "admin.parties.organizations.detail": "دیدن اطلاعات شرکت",
  "admin.marketplace.opportunity.review": "بررسی فرصت",
  "admin.marketplace.opportunity.approve": "تأیید فرصت",
  "admin.marketplace.opportunity.reject": "رد فرصت",
  "admin.marketplace.opportunity.cancel": "لغو مدیریتی فرصت",
  "admin.marketplace.competition.view": "دیدن رقابت",
  "admin.marketplace.result_confirmation.view": "دیدن پروندهٔ تأیید نتیجه",
  "admin.marketplace.result_confirmation.review": "یادداشت در پروندهٔ تأیید نتیجه",
  "admin.marketplace.result_confirmation.extend": "تمدید مهلت تأیید نتیجه",
  "admin.marketplace.result_confirmation.cancel": "بستن پروندهٔ تأیید نتیجه",
  "admin.marketplace.offer.invalidate": "بی‌اعتبار کردن پیشنهاد",
  "admin.marketplace.catalog.read": "دیدن کاتالوگ",
  "admin.marketplace.catalog.manage": "تغییر کاتالوگ",
  "admin.marketplace.catalog.publish_template": "انتشار قالب مشخصات فنی",
  "admin.marketplace.document.review": "بررسی سند فرصت",
  "admin.marketplace.document.review.download": "دریافت سند فرصت",
  "admin.marketplace.dead_letter.list": "دیدن رویدادهای ناموفق",
  "admin.marketplace.dead_letter.commands": "دیدن درخواست‌های اجرای دوباره",
  "admin.marketplace.dead_letter.request": "درخواست اجرای دوبارهٔ رویداد ناموفق",
  "admin.marketplace.dead_letter.confirm": "تأیید اجرای دوبارهٔ رویداد ناموفق",
  "admin.finance.release_cause.record": "ثبت علت آزادسازی تخصیص",
  "admin.finance.released_allocations.list": "دیدن تخصیص‌های آزادشده",
  "admin.finance.invoice_issuance.read": "دیدن وضعیت صدور صورتحساب",
  "admin.finance.invoice_issuance.set": "روشن یا خاموش کردن صدور صورتحساب",
  "admin.finance.fee_account_text.read": "دیدن متن حساب کارمزد",
  "admin.finance.fee_account_text.enter": "ثبت متن حساب کارمزد",
  "admin.finance.rejection_reason_text.read": "دیدن متن دلایل رد رسید",
  "admin.finance.rejection_reason_text.enter": "ثبت متن دلیل رد رسید",
  "admin.finance.receipts.list": "دیدن فهرست رسیدهای پرداخت",
  "admin.finance.receipts.view": "دیدن رسیدهای یک صورتحساب",
  "admin.finance.receipts.download": "دریافت فایل رسید پرداخت",
  "admin.finance.receipts.review": "بررسی رسید پرداخت",
  "admin.finance.payment.confirm": "تأیید پرداخت صورتحساب",
  "admin.finance.payment_confirmation.withdraw": "پس گرفتن تأیید پرداخت",
  "admin.config.audit.read": "دیدن سوابق پیکربندی",
  "admin.config.overview": "دیدن پیکربندی",
  "admin.config.draft.list": "دیدن پیش‌نویس‌های پیکربندی",
  "admin.config.draft.create": "ایجاد پیش‌نویس پیکربندی",
  "admin.config.draft.edit": "ویرایش پیش‌نویس پیکربندی",
  "admin.config.draft.submit": "ارسال پیش‌نویس برای تأیید",
  "admin.config.draft.withdraw": "پس گرفتن پیش‌نویس پیکربندی",
  "admin.config.draft.approve": "تأیید پیش‌نویس پیکربندی",
  "admin.config.draft.reject": "رد پیش‌نویس پیکربندی",
  "admin.config.publish": "انتشار پیکربندی",
  "admin.config.version.list": "دیدن نسخه‌های پیکربندی",
  "admin.config.version.read": "دیدن نسخهٔ پیکربندی",
  "admin.smtp": "دسترسی به تنظیمات ایمیل",
  "admin.smtp.update": "تغییر تنظیمات ایمیل",
  "admin.smtp.test": "ارسال ایمیل آزمایشی",
  "admin.magfa.update": "تغییر اعتبارنامهٔ پیامک",
  "admin.finnotech": "دسترسی به تنظیمات فینوتک",
  "admin.finnotech.update": "تغییر تنظیمات فینوتک",
  "admin.finnotech.replace": "جایگزینی تنظیمات فینوتک",
  "admin.finnotech.write": "ذخیرهٔ تنظیمات فینوتک",
  "admin.finnotech.rollback": "برگرداندن تنظیمات فینوتک",
  "admin.finnotech.credential": "دسترسی به اعتبارنامهٔ فینوتک",
  "admin.finnotech.token": "دسترسی به توکن فینوتک",
  "admin.finnotech.credential-check": "آزمودن اعتبارنامهٔ فینوتک",
  "admin.finnotech.token-validate": "بررسی توکن فینوتک",
  "admin.finnotech.token-refresh": "تازه کردن توکن فینوتک",
  "admin.registration_email_delivery": "دسترسی به گزارش ارسال ایمیل",
  "admin.audit.search": "دیدن سوابق ممیزی",
};

/** The label of a stored action code, or null. A refused attempt is stored as `<action>.denied`; its result says so. */
export function auditActionLabel(action: string): string | null {
  const base = action.replace(/\.denied$/, "");
  return Object.prototype.hasOwnProperty.call(ACTIONS, base) ? ACTIONS[base] : null;
}

/** Stored in place of an account when nobody was signed in. */
export const AUDIT_NOBODY_LABELS: LabelMap = { unauthenticated: "بدون ورود", unknown: "نامشخص" };
