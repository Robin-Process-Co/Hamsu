/**
 * How many people a final approval takes (Decision D-352): types, words and the checks before a change is sent.
 * identity-service decides who may read and change it, and applies it to each approval.
 */
export type Approvers = 1 | 2;
export type ApprovalModeChange = { approvers: Approvers; reason: string; changedBy: string; changedAt: string };
export type ApprovalMode = { process: string; approvers: Approvers; isDefault: boolean; history: ApprovalModeChange[] };

export const APPROVAL_PROCESS_LABELS: Record<string, string> = {
  company_approval: "تأیید نهایی شرکت و نمایندهٔ آن",
  legal_text: "انتشار متن‌های حقوقی",
  evidence_policy: "تأیید سیاست مدارک هویتی خارجی",
};
/** What the setting covers, and what it leaves as it is. */
export const APPROVAL_PROCESS_SCOPES: Record<string, string> = {
  company_approval: "پرونده‌های شرکت، مدیرعامل و حق امضا، فعال‌سازی و جایگزینی نماینده را در بر می‌گیرد. رد، بازگشت برای اصلاح و غیرفعال کردن نماینده همیشه یک نفر می‌خواهد.",
  legal_text: "انتشار شرایط استفاده، سیاست حریم خصوصی و متن‌های رضایت را در بر می‌گیرد. نفر دوم کسی است که متن را ننوشته و نفرستاده باشد. بازگرداندن برای اصلاح همیشه یک نفر می‌خواهد.",
  evidence_policy: "به‌کار افتادن هر نسخهٔ سیاست مدارک اشخاص و شرکت‌های خارجی را در بر می‌گیرد. نفر دوم کسی است که آن نسخه را تهیه نکرده باشد. پایان دادن به نسخهٔ جاری همیشه یک نفر می‌خواهد.",
};
export const APPROVERS_LABELS: Record<Approvers, string> = { 1: "مدیر ارشد به‌تنهایی", 2: "دو نفر" };
/** What each choice means, in the words shown before it is sent. */
export const APPROVERS_EFFECTS: Record<Approvers, string> = {
  1: "تأیید مدیر ارشد به‌تنهایی کافی است. اگر شخص دیگری تأیید کند، تأیید نفر دوم همچنان لازم است.",
  2: "هر تأیید دو نفر می‌خواهد، حتی اگر یکی از آن‌ها مدیر ارشد باشد.",
};
export const WAITING_NOTE = "این تغییر هیچ مورد منتظری را تأیید یا رد نمی‌کند.";
export const REASON_LIMIT = 2000;

const ERRORS: Record<string, string> = {
  SUPER_ADMIN_ONLY: "این بخش فقط برای مدیر ارشد است.",
  APPROVAL_MODE_UNCHANGED: "همین مقدار از پیش ثبت شده است و چیزی عوض نشد. مقدار کنونی در همین صفحه آمده است.",
  VALIDATION: "درخواست پذیرفته نشد. دلیل را بررسی کنید.",
};
/** For an answer that proves that nothing was changed; an unknown outcome has the notice of the page. */
export const approvalModeError = (code: string | null, status: number): string =>
  (code && ERRORS[code]) || (status === 503 ? "سرویس در دسترس نیست و چیزی عوض نشد. کمی بعد دوباره تلاش کنید." : `درخواست پذیرفته نشد (${status}).`);

export const otherChoice = (approvers: Approvers): Approvers => (approvers === 1 ? 2 : 1);

export function reasonProblem(reason: string): string | null {
  const length = reason.trim().length;
  if (length === 0) return "دلیل تغییر را بنویسید.";
  return length > REASON_LIMIT ? "دلیل طولانی‌تر از اندازهٔ مجاز است." : null;
}

const isApprovers = (value: unknown): value is Approvers => value === 1 || value === 2;
const isText = (value: unknown): value is string => typeof value === "string" && value !== "";

/** Null when any entry cannot be read for certain: a wrong number of approvers must never be shown. */
export function parseApprovalModes(body: unknown): ApprovalMode[] | null {
  const modes = (body as { modes?: unknown } | null)?.modes;
  if (!Array.isArray(modes)) return null;
  const readable = modes.every((mode: Partial<ApprovalMode> | null) =>
    mode && isText(mode.process) && isApprovers(mode.approvers) && typeof mode.isDefault === "boolean" && Array.isArray(mode.history) &&
    mode.history.every((change) => change && isApprovers(change.approvers) && isText(change.reason) && isText(change.changedBy) && isText(change.changedAt)));
  return readable ? (modes as ApprovalMode[]) : null;
}
