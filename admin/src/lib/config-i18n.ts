import { formatAdminDateTime } from "./admin-date";
import { WEEKDAYS, type ConfigEditorDay, type ConfigEditorWeek, type ConfigSetting, type ConfigTier, type Weekday } from "./config-types";

/**
 * Text, numbers, units and dates of the configuration screens in Persian (RTL) and English
 * (LTR). Stored values are never changed by display: digits and units are presentation only.
 */
export type ConfigLang = "fa" | "en";

const FA = {
  title: "پیکربندی عملیاتی",
  support: "مقادیر منتشرشده، پیش‌نویس‌ها، تأیید، انتشار و وضعیت همگام‌سازی سرویس‌ها.",
  language: "زبان صفحه",
  tabsLabel: "بخش‌های پیکربندی",
  tabSettings: "تنظیمات",
  settingGroup: "گروه تنظیم‌ها",
  discardEdit: "مقدار نوشته‌شده ذخیره نشده است و از بین می‌رود. ادامه می‌دهید؟",
  tabDrafts: "پیش‌نویس‌ها",
  tabVersions: "نسخه‌ها",
  tabAudit: "سوابق",
  tabSync: "همگام‌سازی",
  loading: "در حال دریافت…",
  retry: "تلاش مجدد",
  none: "—",
  currentVersion: "نسخهٔ جاری",
  version: "نسخهٔ",
  nothingPublished: "هنوز هیچ نسخه‌ای منتشر نشده است. تا نخستین انتشار، سرویس‌های مصرف‌کننده عملیات وابسته به این تنظیمات را رد می‌کنند.",
  publishedAt: "زمان انتشار",
  publishedBy: "منتشرکننده",
  setting: "تنظیم",
  publishedValue: "مقدار منتشرشده",
  proposedValue: "مقدار پیشنهادی",
  state: "وضعیت",
  usedBy: "مصرف‌کننده",
  decision: "مرجع تصمیم",
  action: "اقدام",
  noDecision: "بدون مرجع ثبت‌شده",
  statePublished: "منتشرشده",
  stateNotPublished: "منتشرنشده",
  stateOpen: "در انتظار تصمیم مالک",
  stateOpenHint: "برای این تنظیم هنوز مقدار مصوبی ثبت نشده است؛ تا ثبت تصمیم قابل پیش‌نویس یا انتشار نیست.",
  propose: "پیشنهاد تغییر",
  proposeFirst: "پیشنهاد مقدار",
  hasDraft: "پیش‌نویس باز دارد",
  needsManage: "برای پیشنهاد تغییر، مجوز «تهیهٔ پیش‌نویس پیکربندی» لازم است.",
  editorNew: "پیش‌نویس جدید",
  editorEdit: "ویرایش پیش‌نویس",
  value: "مقدار",
  note: "توضیح تغییر",
  noteHint: "دلیل تغییر را برای تأییدکننده بنویسید.",
  documented: "مقدار مستند",
  useDocumented: "استفاده از مقدار مستند",
  comparison: "مقایسهٔ تغییر",
  from: "از",
  to: "به",
  notSet: "تعیین‌نشده",
  saveDraft: "ذخیرهٔ پیش‌نویس",
  saveChanges: "ذخیرهٔ تغییرات",
  cancel: "انصراف",
  editVoids: "این پیش‌نویس تأیید شده است. با ذخیرهٔ تغییر، تأیید باطل می‌شود و باید دوباره برای تأیید ارسال شود.",
  requires: "وابسته به",
  dependencyMissing: "این تنظیم به تنظیم دیگری وابسته است که هنوز منتشر نشده؛ هر دو باید در یک انتشار بیایند:",
  unitMb: "مگابایت",
  listHint: "کدها را با ویرگول جدا کنید.",
  draftsEmpty: "پیش‌نویس بازی وجود ندارد.",
  change: "تغییر",
  author: "نویسنده",
  reviewer: "تصمیم‌گیرنده",
  select: "انتخاب برای انتشار",
  submit: "ارسال برای تأیید",
  withdraw: "پس‌گرفتن",
  edit: "ویرایش",
  approve: "تأیید",
  reject: "رد",
  rejectReason: "دلیل رد",
  rejectConfirm: "ثبت رد",
  selfApproval: "شما نویسندهٔ این پیش‌نویس هستید و نمی‌توانید دربارهٔ آن تصمیم بگیرید.",
  selfApprovalSuperAdmin: "این پیش‌نویس را خودتان نوشته‌اید. تأیید شما با عنوان «تأیید توسط نویسنده» ثبت می‌شود.",
  selfApproved: "تأیید توسط نویسنده",
  selfApprovedOther: "این تأیید را نویسندهٔ پیش‌نویس داده است؛ فقط خود او می‌تواند آن را منتشر کند.",
  approvalStale: "تأیید برای نسخهٔ قبلی این پیش‌نویس بوده و دیگر معتبر نیست.",
  publishSelected: "انتشار موارد انتخاب‌شده",
  publishTitle: "تأیید انتشار",
  publishExplain: "این تغییرها به‌صورت یک نسخهٔ جدید و غیرقابل‌تغییر منتشر می‌شوند. بازگرداندن هر مقدار فقط با یک انتشار تأییدشدهٔ جدید ممکن است.",
  publishOn: "بر پایهٔ نسخهٔ",
  publishConfirm: "انتشار نسخهٔ جدید",
  publishedOk: "نسخهٔ جدید منتشر شد:",
  savedOk: "پیش‌نویس ذخیره شد.",
  doneOk: "انجام شد.",
  statusDraft: "پیش‌نویس",
  statusPending: "در انتظار تأیید",
  statusApproved: "تأییدشده",
  statusRejected: "ردشده",
  statusPublished: "منتشرشده",
  statusSuperseded: "جایگزین‌شده",
  statusWithdrawn: "پس‌گرفته‌شده",
  versionsEmpty: "هنوز نسخه‌ای منتشر نشده است.",
  current: "جاری",
  changes: "تغییرها",
  allValues: "همهٔ مقادیر این نسخه",
  previous: "مقدار قبلی",
  newValue: "مقدار جدید",
  approver: "تأییدکننده",
  restore: "پیشنهاد بازگردانی این مقدار",
  restoreHint: "بازگردانی یک پیش‌نویس جدید می‌سازد که باید تأیید و منتشر شود.",
  immutable: "نسخه‌های منتشرشده ویرایش یا حذف نمی‌شوند.",
  auditEmpty: "سابقه‌ای ثبت نشده است.",
  time: "زمان",
  operator: "کاربر",
  result: "نتیجه",
  detail: "جزئیات",
  resultSuccess: "موفق",
  resultFailure: "ناموفق",
  resultDenied: "ردشده",
  reason: "دلیل",
  syncExplain: "هر سرویس پس از اعمال نسخه، آن را گزارش می‌کند. سرویسی که از نسخهٔ جاری عقب باشد، در تطبیق دوره‌ای بعدی به‌روز می‌شود.",
  service: "سرویس",
  appliedVersion: "نسخهٔ اعمال‌شده",
  reportedAt: "آخرین گزارش",
  syncOk: "همگام",
  syncBehind: "عقب‌تر از نسخهٔ جاری",
  syncNever: "بدون گزارش",
  syncNothing: "نسخه‌ای برای اعمال وجود ندارد",
  more: "موارد قدیمی‌تر",
  category_publishing: "انتشار فرصت",
  category_competition: "رقابت",
  category_allocation: "تخصیص",
  category_fees: "کارمزد",
  category_documents: "مدارک",
  category_retention: "مدت نگهداری مدارک",
  retentionNotice: "این مدت‌ها فقط ثبت می‌شوند. هیچ مدرکی حذف نمی‌شود تا سیاست نگهداری و روش حذف پس از بررسی حقوقی تأیید شوند.",
  usedByNone: "هیچ سرویسی",
  unit_hours: "ساعت",
  unit_minutes: "دقیقه",
  unit_seconds: "ثانیه",
  unit_bytes: "بایت",
  unit_percent: "درصد",
  unit_points: "امتیاز",
  unit_days: "روز",
  unit_months: "ماه",
  editors: "ویرایشگران",
  approvedRevision: "بازنگری تأییدشده",
  history: "سوابق اقدام‌ها",
  historyNone: "برای این نسخه سوابق تفصیلی ثبت نشده است.",
  event_create: "ایجاد پیش‌نویس",
  event_edit: "ویرایش",
  event_submit: "ارسال برای تأیید",
  event_approve: "تأیید",
  event_reject: "رد",
  event_withdraw: "انصراف",
  event_publish: "انتشار",
  revision: "بازنگری",
  tiersLegend: "پله‌های حجم و نرخ هر پله",
  tierUpTo: "سقف حجم پله (ریال)",
  tierOpen: "بالاتر از آخرین سقف",
  tierRate: "نرخ (درصد)",
  tierAdd: "افزودن پله",
  tierRemove: "حذف پله",
  tierHint: "هر پله حجم‌های بالاتر از سقف پلهٔ قبل تا سقف خودش را در بر می‌گیرد. پلهٔ آخر سقف ندارد.",
  tierNo: "پلهٔ",
  tierUpToShort: "تا",
  tierAbove: "بالاتر",
  weekday_saturday: "شنبه", weekday_sunday: "یکشنبه", weekday_monday: "دوشنبه", weekday_tuesday: "سه‌شنبه",
  weekday_wednesday: "چهارشنبه", weekday_thursday: "پنجشنبه", weekday_friday: "جمعه",
  hoursTo: "تا", dayClosed: "بدون رقابت",
  hoursLegend: "ساعات کاری روزهای هفته",
  hoursHint: "وضعیت هر هفت روز را تعیین کنید. هر رقابت باید در یک روز و درون همین ساعت‌ها شروع و تمام شود؛ پایان درست در ساعت پایان پذیرفته می‌شود. ساعت‌ها ۲۴ساعته‌اند و دیرترین ساعت پایان ۲۳:۵۹ است.",
  hoursZone: "منطقهٔ زمانی این ساعت‌ها:",
  hoursZoneMissing: "منطقهٔ زمانی هنوز منتشر نشده است. باید پیش از این ساعت‌ها یا همراه آن‌ها منتشر شود.",
  dayChoose: "انتخاب کنید", dayState: "وضعیت روز", dayOpen: "رقابت برگزار می‌شود", dayFrom: "ساعت شروع", dayUntil: "ساعت پایان",
  dayUnset: "وضعیت این روز را انتخاب کنید.",
  dayTimes: "ساعت‌ها را مانند ۰۸:۰۰ وارد کنید؛ ساعت پایان باید دیرتر از ساعت شروع باشد.",
  err_WEEKLY_HOURS_INVALID: "برای هر روز هفته یا هیچ ساعتی تعیین نشود، یا ساعت شروع و ساعت پایانی دیرتر در همان روز.",
  err_OPERATING_HOURS_SHORTER_THAN_MINIMUM_DURATION: "هیچ روزی به اندازهٔ حداقل مدت رقابت باز نیست.",
  rial: "ریال",
  err_SCHEDULE_REQUIRED: "دست‌کم دو پله لازم است.",
  err_TIER_RATE_INVALID: "نرخ هر پله باید عددی بین ۰ و ۱۰۰ باشد.",
  err_TIER_BOUND_INVALID: "سقف هر پله باید عدد صحیح مثبت به ریال باشد.",
  err_TIER_BOUNDS_NOT_ASCENDING: "سقف پله‌ها باید صعودی باشد.",
  err_LAST_TIER_BOUNDED: "پلهٔ آخر نباید سقف داشته باشد.",
  err_ENTRY_NOT_ENABLED: "در این مرحله فقط ریال قابل فعال‌سازی است.",
  err_OPERATOR_TOKEN_INVALID: "نشست شما معتبر نیست. دوباره وارد شوید.",
  err_OPERATOR_MISMATCH: "درخواست با هویت حساب شما مطابقت ندارد و انجام نشد.",
  err_OPERATOR_TOKEN_REPLAYED: "این درخواست قبلاً ارسال شده است. صفحه را تازه کنید.",
  err_SIGNING_KEYS_STALE: "انجام عملیات‌های مدیریتی موقتاً ممکن نیست. با مدیر سامانه تماس بگیرید.",
  err_COMMAND_CLIENT_REJECTED: "درخواست از سرویس مجاز ارسال نشده است.",
  err_COMMAND_AUTH_REQUIRED: "ارتباط با سرویس پیکربندی تأیید نشد. با مدیر سامانه تماس بگیرید.",
  err_PERMISSION_KEY_NOT_APPROVED: "این عملیات با مجوز لازم انجام نشده است.",
  err_CONFIG_SNAPSHOT_INVALID: "ترکیب مقادیر سازگار نیست: حداقل مدت باید از حداکثر بیشتر نباشد، فاصلهٔ پیش‌فرض پیشنهاد خودکار از حداقل کمتر نباشد و مدل تعرفهٔ انتخاب‌شده کامل باشد. تعرفهٔ پلکانی هنوز قابل انتخاب نیست. چیزی منتشر نشد.",
  unit_count: "",
  enum_fixed: "ثابت",
  enum_tiered: "پلکانی",
  "service_opportunity-service": "سرویس فرصت",
  "service_competition-service": "سرویس رقابت",
  "act_draft.create": "ایجاد پیش‌نویس",
  "act_draft.edit": "ویرایش پیش‌نویس",
  "act_draft.submit": "ارسال برای تأیید",
  "act_draft.withdraw": "پس‌گرفتن پیش‌نویس",
  "act_draft.approve": "تأیید پیش‌نویس",
  "act_draft.reject": "رد پیش‌نویس",
  act_publish: "انتشار نسخه",
  denied: "رد دسترسی",
  err_NETWORK: "ارتباط با پنل برقرار نشد. دوباره تلاش کنید.",
  err_COMMAND_OUTCOME_UNKNOWN: "نتیجه تأیید نشد و ممکن است تغییر ثبت شده باشد. وضعیت فعلی دوباره خوانده می‌شود؛ پیش از تکرار، آن را بررسی کنید.",
  err_PUBLICATION_STATE_INCONSISTENT: "نسخه منتشر شد، اما وضعیت پیش‌نویس‌ها به‌روز نشد. دوباره منتشر نکنید و موضوع را گزارش کنید.",
  err_PUBLICATION_LOCK_UNAVAILABLE: "انتشار آغاز نشد و چیزی ارسال نشد. دوباره تلاش کنید.",
  err_READ_PENDING: "این درخواست ارسال نشد. ابتدا پیام بالای صفحه را بررسی کنید.",
  err_COMMAND_IN_FLIGHT: "درخواست قبلی هنوز در حال ارسال است و این درخواست ارسال نشد.",
  err_UNAUTHORIZED: "نشست شما پایان یافته است. دوباره وارد شوید.",
  err_ABOVE_MAXIMUM: "مقدار از بیشینهٔ مجاز بیشتر است.",
  err_TIERED_NOT_AVAILABLE: "تعرفهٔ پلکانی هنوز قابل انتخاب نیست؛ پیش‌نیازهای آن کامل نشده است.",
  err_FULL_OFFER_RULES_NOT_AVAILABLE: "این نسخهٔ قواعد رقابت هنوز قابل انتشار نیست؛ پیش‌نیازهای آن کامل نشده است.",
  err_FORBIDDEN: "مجوز این کار را ندارید.",
  err_CONFIG_COMMAND_UNAVAILABLE: "سرویس پیکربندی در دسترس نیست. تغییری انجام نشد.",
  err_CONFIG_COMMAND_UNCONFIGURED: "اتصال پنل به سرویس پیکربندی هنوز برقرار نشده است.",
  err_CONFIG_KEY_NOT_APPROVED: "برای این تنظیم هنوز تصمیم مصوبی ثبت نشده است.",
  err_CONFIG_KEY_UNKNOWN: "این تنظیم در فهرست تنظیمات وجود ندارد.",
  err_NOT_A_NUMBER: "یک عدد وارد کنید.",
  err_NOT_AN_INTEGER: "یک عدد صحیح وارد کنید.",
  err_BELOW_MINIMUM: "مقدار از کمینهٔ مجاز کمتر است.",
  err_NOT_AN_ALLOWED_VALUE: "یکی از گزینه‌های مجاز را انتخاب کنید.",
  err_TEXT_REQUIRED: "متن لازم است.",
  err_NOT_A_TIME_ZONE: "نام منطقهٔ زمانی معتبر نیست.",
  err_LIST_REQUIRED: "دست‌کم یک مورد لازم است.",
  err_NOT_A_CODE: "هر مورد باید یک کد سه‌حرفی باشد.",
  err_DUPLICATE_ENTRY: "یک مورد تکرار شده است.",
  err_REQUIRED_ENTRY_MISSING: "یک مورد الزامی در فهرست نیست.",
  err_CONFIG_VALUE_INVALID: "مقدار معتبر نیست.",
  err_NO_CHANGE: "این مقدار با مقدار منتشرشده یکسان است.",
  err_DRAFT_EXISTS: "این تنظیم یک پیش‌نویس باز دارد.",
  err_DRAFT_CHANGED: "این پیش‌نویس توسط فرد دیگری تغییر کرده است. صفحه به‌روز شد؛ دوباره بررسی کنید.",
  err_DRAFT_CLOSED: "این پیش‌نویس دیگر قابل تغییر نیست.",
  err_DRAFT_NOT_PENDING: "این پیش‌نویس در انتظار تأیید نیست.",
  err_DRAFT_NOT_SUBMITTABLE: "این پیش‌نویس قابل ارسال نیست.",
  err_SELF_APPROVAL_REJECTED: "نویسندهٔ پیش‌نویس نمی‌تواند دربارهٔ آن تصمیم بگیرد.",
  err_JUSTIFICATION_REQUIRED: "دلیل رد را بنویسید.",
  err_APPROVAL_REQUIRED: "هر پیش‌نویس باید برای محتوای فعلی خود تأیید معتبر داشته باشد.",
  err_CONFIG_VERSION_CONFLICT: "هم‌زمان نسخهٔ دیگری منتشر شد. چیزی منتشر نشد؛ پس از بررسی دوباره تلاش کنید.",
  err_CONFIG_DEPENDENCY_MISSING: "یک تنظیم به تنظیم دیگری وابسته است که در این انتشار یا نسخهٔ جاری نیست.",
  err_PUBLICATION_IN_PROGRESS: "این پیش‌نویس‌ها در یک انتشار ناتمام هستند. همان مجموعه را دوباره منتشر کنید.",
  err_PUBLICATION_OUTCOME_UNKNOWN: "نتیجهٔ انتشار تأیید نشد و ممکن است انجام شده باشد. ابتدا وضعیت را بررسی کنید؛ اگر کامل نشده بود، همان پیش‌نویس‌ها را دوباره منتشر کنید.",
  err_VALIDATION: "اطلاعات واردشده کامل نیست.",
  err_default: "این درخواست پذیرفته نشد.",
};

const EN: Record<keyof typeof FA, string> = {
  title: "Operational configuration",
  support: "Published values, drafts, approval, publication and service synchronization.",
  language: "Page language",
  tabsLabel: "Configuration sections",
  tabSettings: "Settings",
  settingGroup: "Setting group",
  discardEdit: "The typed value is not saved and will be lost. Continue?",
  tabDrafts: "Drafts",
  tabVersions: "Versions",
  tabAudit: "Audit",
  tabSync: "Synchronization",
  loading: "Loading…",
  retry: "Try again",
  none: "—",
  currentVersion: "Current version",
  version: "Version",
  nothingPublished: "No version has been published yet. Until the first publication, consumer services refuse the operations that depend on these settings.",
  publishedAt: "Published at",
  publishedBy: "Published by",
  setting: "Setting",
  publishedValue: "Published value",
  proposedValue: "Proposed value",
  state: "State",
  usedBy: "Used by",
  decision: "Decision",
  action: "Action",
  noDecision: "No recorded decision",
  statePublished: "Published",
  stateNotPublished: "Not published",
  stateOpen: "Awaiting owner decision",
  stateOpenHint: "No approved value is recorded for this setting. It cannot be drafted or published until a decision is recorded.",
  propose: "Propose change",
  proposeFirst: "Propose value",
  hasDraft: "Has an open draft",
  needsManage: "Proposing a change needs the configuration draft permission.",
  editorNew: "New draft",
  editorEdit: "Edit draft",
  value: "Value",
  note: "Change note",
  noteHint: "Tell the approver why this change is needed.",
  documented: "Documented value",
  useDocumented: "Use the documented value",
  comparison: "Change comparison",
  from: "From",
  to: "To",
  notSet: "Not set",
  saveDraft: "Save draft",
  saveChanges: "Save changes",
  cancel: "Cancel",
  editVoids: "This draft is approved. Saving a change voids the approval, and the draft must be sent for approval again.",
  requires: "Depends on",
  dependencyMissing: "This setting depends on another setting that is not published yet; both must be in one publication:",
  unitMb: "MB",
  listHint: "Separate codes with commas.",
  draftsEmpty: "There are no open drafts.",
  change: "Change",
  author: "Author",
  reviewer: "Decided by",
  select: "Select for publication",
  submit: "Send for approval",
  withdraw: "Withdraw",
  edit: "Edit",
  approve: "Approve",
  reject: "Reject",
  rejectReason: "Reason for rejection",
  rejectConfirm: "Record rejection",
  selfApproval: "You are an author of this draft and cannot decide on it.",
  selfApprovalSuperAdmin: "You wrote this draft. Your approval is recorded as “approved by its author”.",
  selfApproved: "Approved by its author",
  selfApprovedOther: "Approved by its author; only that person can publish it.",
  approvalStale: "The approval was given on an earlier revision of this draft and is no longer valid.",
  publishSelected: "Publish selected",
  publishTitle: "Confirm publication",
  publishExplain: "These changes are published as one new, immutable version. Restoring a value takes a new approved publication.",
  publishOn: "Built on version",
  publishConfirm: "Publish new version",
  publishedOk: "New version published:",
  savedOk: "Draft saved.",
  doneOk: "Done.",
  statusDraft: "Draft",
  statusPending: "Pending approval",
  statusApproved: "Approved",
  statusRejected: "Rejected",
  statusPublished: "Published",
  statusSuperseded: "Superseded",
  statusWithdrawn: "Withdrawn",
  versionsEmpty: "No version has been published yet.",
  current: "Current",
  changes: "Changes",
  allValues: "All values of this version",
  previous: "Previous value",
  newValue: "New value",
  approver: "Approver",
  restore: "Propose restoring this value",
  restoreHint: "Restoring creates a new draft that must be approved and published.",
  immutable: "Published versions are never edited or deleted.",
  auditEmpty: "No history has been recorded.",
  time: "Time",
  operator: "Operator",
  result: "Result",
  detail: "Details",
  resultSuccess: "Succeeded",
  resultFailure: "Failed",
  resultDenied: "Denied",
  reason: "Reason",
  syncExplain: "Each service reports the version it has applied. A service behind the current version catches up at its next reconciliation.",
  service: "Service",
  appliedVersion: "Applied version",
  reportedAt: "Last report",
  syncOk: "Synchronized",
  syncBehind: "Behind the current version",
  syncNever: "No report",
  syncNothing: "Nothing to apply",
  more: "Older entries",
  category_publishing: "Opportunity publishing",
  category_competition: "Competition",
  category_allocation: "Allocation",
  category_fees: "Fees",
  category_documents: "Documents",
  category_retention: "Document retention periods",
  retentionNotice: "These periods are only recorded. No document is deleted until the retention policy and the deletion procedure are approved after legal review.",
  usedByNone: "No service",
  unit_hours: "h",
  unit_minutes: "min",
  unit_seconds: "s",
  unit_bytes: "bytes",
  unit_percent: "%",
  unit_points: "points",
  unit_days: "days",
  unit_months: "months",
  editors: "Editors",
  approvedRevision: "Approved revision",
  history: "Action history",
  historyNone: "No detailed history is recorded for this version.",
  event_create: "Draft created",
  event_edit: "Edited",
  event_submit: "Sent for approval",
  event_approve: "Approved",
  event_reject: "Rejected",
  event_withdraw: "Withdrawn",
  event_publish: "Published",
  revision: "Revision",
  tiersLegend: "Volume tiers and the rate of each",
  tierUpTo: "Tier upper bound (IRR)",
  tierOpen: "Above the last bound",
  tierRate: "Rate (percent)",
  tierAdd: "Add tier",
  tierRemove: "Remove tier",
  tierHint: "A tier covers volumes above the previous bound up to its own. The last tier has no bound.",
  tierNo: "Tier",
  tierUpToShort: "up to",
  tierAbove: "above",
  weekday_saturday: "Saturday", weekday_sunday: "Sunday", weekday_monday: "Monday", weekday_tuesday: "Tuesday",
  weekday_wednesday: "Wednesday", weekday_thursday: "Thursday", weekday_friday: "Friday",
  hoursTo: "to", dayClosed: "no competition",
  hoursLegend: "Operating hours of the weekdays",
  hoursHint: "Decide each of the seven days. A competition must start and end on one day and inside these hours; an end exactly at the closing time is accepted. Times use the 24-hour clock; the latest closing time is 23:59.",
  hoursZone: "Time zone of these hours:",
  hoursZoneMissing: "The time zone is not published yet. It must be published before these hours or together with them.",
  dayChoose: "Choose", dayState: "State of the day", dayOpen: "Competitions run", dayFrom: "Opening time", dayUntil: "Closing time",
  dayUnset: "Choose the state of this day.",
  dayTimes: "Enter the times like 08:00; the closing time must be later than the opening time.",
  err_WEEKLY_HOURS_INVALID: "Each weekday needs either no hours, or an opening time and a later closing time on the same day.",
  err_OPERATING_HOURS_SHORTER_THAN_MINIMUM_DURATION: "No day is open for as long as the minimum competition duration.",
  rial: "IRR",
  err_SCHEDULE_REQUIRED: "At least two tiers are required.",
  err_TIER_RATE_INVALID: "Every tier rate must be a number from 0 to 100.",
  err_TIER_BOUND_INVALID: "Every tier bound must be a positive whole number of IRR.",
  err_TIER_BOUNDS_NOT_ASCENDING: "Tier bounds must increase.",
  err_LAST_TIER_BOUNDED: "The last tier must not have a bound.",
  err_ENTRY_NOT_ENABLED: "Only IRR can be enabled in this phase.",
  err_OPERATOR_TOKEN_INVALID: "Your session is not valid. Sign in again.",
  err_OPERATOR_MISMATCH: "The request does not match your account and was not carried out.",
  err_OPERATOR_TOKEN_REPLAYED: "This request was already sent. Refresh the page.",
  err_SIGNING_KEYS_STALE: "Administrative operations are temporarily unavailable. Contact the system administrator.",
  err_COMMAND_CLIENT_REJECTED: "The request was not sent by an authorized service.",
  err_COMMAND_AUTH_REQUIRED: "The connection to the configuration service was not verified. Contact the system administrator.",
  err_PERMISSION_KEY_NOT_APPROVED: "This operation was not carried out with the required permission.",
  err_CONFIG_SNAPSHOT_INVALID: "The values do not fit together: the minimum duration must not exceed the maximum, the default automatic-bid interval must not be below the minimum, and the selected tariff model must be complete. The Tiered tariff cannot be selected yet. Nothing was published.",
  unit_count: "",
  enum_fixed: "Fixed",
  enum_tiered: "Tiered",
  "service_opportunity-service": "Opportunity service",
  "service_competition-service": "Competition service",
  "act_draft.create": "Draft created",
  "act_draft.edit": "Draft edited",
  "act_draft.submit": "Sent for approval",
  "act_draft.withdraw": "Draft withdrawn",
  "act_draft.approve": "Draft approved",
  "act_draft.reject": "Draft rejected",
  act_publish: "Version published",
  denied: "Access denied",
  err_NETWORK: "The panel could not be reached. Try again.",
  err_COMMAND_OUTCOME_UNKNOWN: "The outcome was not confirmed and the change may have been recorded. The present state is being read again; check it before repeating.",
  err_PUBLICATION_STATE_INCONSISTENT: "The version was published, but its drafts could not be marked. Do not publish them again; report this.",
  err_PUBLICATION_LOCK_UNAVAILABLE: "The publication could not be started and nothing was sent. Try again.",
  err_READ_PENDING: "This request was not sent. Check the message at the top of the page first.",
  err_COMMAND_IN_FLIGHT: "The previous request is still being sent, and this one was not sent.",
  err_UNAUTHORIZED: "Your session has ended. Sign in again.",
  err_ABOVE_MAXIMUM: "The value is above the allowed maximum.",
  err_TIERED_NOT_AVAILABLE: "The Tiered tariff cannot be selected yet; its prerequisites are not complete.",
  err_FULL_OFFER_RULES_NOT_AVAILABLE: "This competition rules version cannot be published yet; its prerequisites are not complete.",
  err_FORBIDDEN: "You do not have permission for this.",
  err_CONFIG_COMMAND_UNAVAILABLE: "The configuration service is unavailable. Nothing was changed.",
  err_CONFIG_COMMAND_UNCONFIGURED: "The panel is not connected to the configuration service yet.",
  err_CONFIG_KEY_NOT_APPROVED: "No approved decision is recorded for this setting yet.",
  err_CONFIG_KEY_UNKNOWN: "This setting is not in the registry.",
  err_NOT_A_NUMBER: "Enter a number.",
  err_NOT_AN_INTEGER: "Enter a whole number.",
  err_BELOW_MINIMUM: "The value is below the allowed minimum.",
  err_NOT_AN_ALLOWED_VALUE: "Choose one of the allowed values.",
  err_TEXT_REQUIRED: "Text is required.",
  err_NOT_A_TIME_ZONE: "This is not a valid time zone name.",
  err_LIST_REQUIRED: "At least one entry is required.",
  err_NOT_A_CODE: "Every entry must be a three-letter code.",
  err_DUPLICATE_ENTRY: "An entry is repeated.",
  err_REQUIRED_ENTRY_MISSING: "A required entry is missing from the list.",
  err_CONFIG_VALUE_INVALID: "The value is not valid.",
  err_NO_CHANGE: "This is the same as the published value.",
  err_DRAFT_EXISTS: "This setting already has an open draft.",
  err_DRAFT_CHANGED: "Someone else changed this draft. The page was refreshed; review it again.",
  err_DRAFT_CLOSED: "This draft can no longer be changed.",
  err_DRAFT_NOT_PENDING: "This draft is not waiting for approval.",
  err_DRAFT_NOT_SUBMITTABLE: "This draft cannot be sent for approval.",
  err_SELF_APPROVAL_REJECTED: "An author of a draft cannot decide on it.",
  err_JUSTIFICATION_REQUIRED: "Enter the reason for the rejection.",
  err_APPROVAL_REQUIRED: "Every draft needs a valid approval of its current content.",
  err_CONFIG_VERSION_CONFLICT: "Another version was published at the same time. Nothing was published; review and try again.",
  err_CONFIG_DEPENDENCY_MISSING: "A setting depends on another that is neither in this publication nor in the current version.",
  err_PUBLICATION_IN_PROGRESS: "These drafts belong to an unfinished publication. Publish that same set again.",
  err_PUBLICATION_OUTCOME_UNKNOWN: "The publication was not confirmed and may have been made. Check the state first; if it is not finished, publish the same drafts again.",
  err_VALIDATION: "The information entered is incomplete.",
  err_default: "The request was not accepted.",
};

export type ConfigTextKey = keyof typeof FA;
export const CONFIG_TEXT: Record<ConfigLang, Record<ConfigTextKey, string>> = { fa: FA, en: EN };

export function configErrorText(lang: ConfigLang, code: string | null): string {
  const table = CONFIG_TEXT[lang] as Record<string, string>;
  return (code && table[`err_${code}`]) || table.err_default;
}

const FA_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

/** Shows digits in the page language. Input is a plain Latin-digit string. */
export function localDigits(lang: ConfigLang, text: string): string {
  if (lang === "en") return text;
  return text.replace(/\d/g, (d) => FA_DIGITS[Number(d)]).replace(/(?<=[۰-۹])\.(?=[۰-۹])/g, "٫");
}

/** Reads a typed number in Persian, Arabic-Indic or Latin digits as a Latin-digit string. */
export function latinDigits(text: string): string {
  return text
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[٫]/g, ".")
    .replace(/[٬,\s]/g, "");
}

function grouped(lang: ConfigLang, plain: string): string {
  const [whole, fraction] = plain.split(".");
  const sign = whole.startsWith("-") ? "-" : "";
  const digits = whole.replace("-", "").replace(/\B(?=(\d{3})+(?!\d))/g, lang === "fa" ? "٬" : ",");
  const body = fraction !== undefined ? `${digits}.${fraction}` : digits;
  const shown = localDigits(lang, body);
  // The minus sign stays on the left of the number in both directions.
  return sign ? `\u200e−${shown}` : shown;
}

const MB = 1024 * 1024;

const EMPTY_SCHEDULE: ConfigTier[] = [{ upTo: "", percent: "" }, { upTo: null, percent: "" }];

/** The week held in the editor's text. Never throws: a day that is not there is undecided, so no day is closed by omission. */
export function editorWeek(text: string): ConfigEditorWeek {
  let held: Partial<ConfigEditorWeek> = {};
  try {
    held = (JSON.parse(text) as Partial<ConfigEditorWeek> | null) ?? {};
  } catch {
    // fall through
  }
  return Object.fromEntries(WEEKDAYS.map((name) => [name, { state: "", open: "", close: "", ...held[name] }])) as ConfigEditorWeek;
}

/** A typed time of day as "HH:MM", in any of the accepted digits; null when it is not one. */
function clock(typed: string): string | null {
  if (/[\s,٬]/.test(typed.trim())) return null; // latinDigits drops these; "1 2:00" is not a time
  const [, hour, minute] = /^(\d{1,2}):(\d{2})$/.exec(latinDigits(typed)) ?? [];
  return hour && Number(hour) < 24 && Number(minute) < 60 ? `${hour.padStart(2, "0")}:${minute}` : null;
}

/** What is missing in one day of the editor, or null. */
export function dayProblem(day: ConfigEditorDay): "dayUnset" | "dayTimes" | null {
  if (day.state !== "open") return day.state ? null : "dayUnset";
  const from = clock(day.open);
  const until = clock(day.close);
  return from && until && until > from ? null : "dayTimes";
}

/** The tiers held in the editor's text. Never throws: unreadable text is an empty schedule. */
export function editorTiers(text: string): ConfigTier[] {
  try {
    const parsed = JSON.parse(text) as ConfigTier[];
    if (Array.isArray(parsed) && parsed.length >= 2) return parsed.map((tier, i) => ({ upTo: i === parsed.length - 1 ? null : String(tier.upTo ?? ""), percent: String(tier.percent ?? "") }));
  } catch {
    // fall through
  }
  return EMPTY_SCHEDULE;
}

/** The number shown in the editor for a stored value: megabytes for byte sizes, the value itself otherwise. */
export function editorText(setting: ConfigSetting, value: unknown): string {
  if (setting.type === "weekly_hours") {
    if (!value || typeof value !== "object") return "{}";
    const stored = value as Partial<Record<Weekday, { open: string; close: string } | null>>;
    const day = (hours: { open: string; close: string } | null | undefined) =>
      hours ? { state: "open", ...hours } : { state: hours === null ? "closed" : "", open: "", close: "" };
    return JSON.stringify(Object.fromEntries(WEEKDAYS.map((name) => [name, day(stored[name])])));
  }
  if (setting.type === "tariff_schedule") return JSON.stringify(Array.isArray(value) && value.length ? value : EMPTY_SCHEDULE);
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.join(", ");
  if (setting.unit === "bytes" && typeof value === "number") return String(value / MB);
  return String(value);
}

/** The value to send for what the operator typed; `null` when it cannot be a value of this setting's shape. */
export function editorValue(setting: ConfigSetting, text: string): unknown | null {
  const raw = text.trim();
  if (!raw) return null;
  switch (setting.type) {
    case "integer":
    case "decimal": {
      const plain = latinDigits(raw);
      if (!/^-?\d+(\.\d+)?$/.test(plain)) return null;
      if (setting.unit === "bytes") {
        const bytes = Number(plain) * MB;
        return Number.isSafeInteger(bytes) ? bytes : null;
      }
      return setting.type === "integer" ? (/^-?\d+$/.test(plain) ? Number(plain) : null) : plain;
    }
    case "tariff_schedule": {
      const tiers = editorTiers(raw).map((tier) => ({
        upTo: tier.upTo === null ? null : latinDigits(tier.upTo).replace(/[,٬\s]/g, ""),
        percent: latinDigits(tier.percent).trim(),
      }));
      const complete = tiers.every((tier) => /^\d+(\.\d+)?$/.test(tier.percent) && (tier.upTo === null || /^\d+$/.test(tier.upTo)));
      return complete ? tiers : null;
    }
    case "weekly_hours": {
      const week = editorWeek(raw);
      if (WEEKDAYS.some((name) => dayProblem(week[name]))) return null;
      return Object.fromEntries(WEEKDAYS.map((name) => [name, week[name].state === "open" ? { open: clock(week[name].open), close: clock(week[name].close) } : null]));
    }
    case "string_list":
      return raw.split(/[,،]/).map((s) => s.trim().toUpperCase()).filter(Boolean);
    default:
      return raw;
  }
}

/** A stored value as the operator reads it: localized digits, unit and option names. */
export function displayValue(lang: ConfigLang, setting: ConfigSetting | undefined, value: unknown): string {
  const t = CONFIG_TEXT[lang] as Record<string, string>;
  if (value === null || value === undefined) return t.notSet;
  if (Array.isArray(value) && value.every((v) => v && typeof v === "object")) {
    // A tariff schedule: one clause per tier, in order.
    const percent = (p: unknown) => (lang === "fa" ? `${grouped(lang, String(p))}٪` : `${grouped(lang, String(p))}%`);
    return (value as ConfigTier[])
      .map((tier) => (tier.upTo === null ? `${t.tierAbove}: ${percent(tier.percent)}` : `${t.tierUpToShort} ${grouped(lang, String(tier.upTo))} ${t.rial}: ${percent(tier.percent)}`))
      .join(lang === "fa" ? "؛ " : "; ");
  }
  if (Array.isArray(value)) return value.join(lang === "fa" ? "، " : ", ");
  if (typeof value === "object") {
    // Weekly operating hours: one clause per weekday, in the order of the week.
    const hours = value as Record<string, { open: string; close: string } | null>;
    return WEEKDAYS.filter((day) => day in hours)
      .map((day) => `${t[`weekday_${day}`]}: ${hours[day] ? `${grouped(lang, hours[day]!.open)} ${t.hoursTo} ${grouped(lang, hours[day]!.close)}` : t.dayClosed}`)
      .join(lang === "fa" ? "؛ " : "; ");
  }
  if (!setting) return String(value);
  if (setting.type === "enum") return t[`enum_${String(value)}`] ?? String(value);
  if (setting.type === "string") return String(value);
  if (setting.unit === "bytes" && typeof value === "number" && value % MB === 0) return `${grouped(lang, String(value / MB))} ${t.unitMb}`;
  const number = grouped(lang, String(value));
  if (setting.unit === "percent") return lang === "fa" ? `${number}٪` : `${number}%`;
  const unit = setting.unit ? t[`unit_${setting.unit}`] : "";
  return unit ? `${number} ${unit}` : number;
}

export function unitLabel(lang: ConfigLang, setting: ConfigSetting): string {
  const t = CONFIG_TEXT[lang] as Record<string, string>;
  if (setting.unit === "bytes") return t.unitMb;
  return setting.unit ? t[`unit_${setting.unit}`] : "";
}

export const configDate = (lang: ConfigLang, value: string | null | undefined, seconds = false): string =>
  formatAdminDateTime(value, { seconds, english: lang === "en" });

export const configNumber = (lang: ConfigLang, n: number): string => grouped(lang, String(n));
