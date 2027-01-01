import { REASON_LABELS, REJECTION_REASONS, type RejectionReason } from "./receipt-view";

/**
 * Invoice issuance, the text that says where the fee is paid, and the texts of the rejection reasons: types, words and
 * the checks before a command is sent. competition-service and contract-service decide every one of them.
 */
export type IssuanceChange = { changeId: string; enabled: boolean; previousEnabled: boolean | null; actorId: string; changedAt: string };
export type Issuance = {
  state: { enabled: boolean; changedAt: string | null; changedBy: string | null };
  history: IssuanceChange[];
  /** False where issuance may not be enabled; disabling is always possible. */
  enableAvailable: boolean;
  testInvoicesOnly: boolean;
};
export type AccountVersion = { versionNo: number; text: string | null; testContent: boolean; enteredBy: string; enteredAt: string };
export type AccountText = { inForce: AccountVersion | null; versions: AccountVersion[]; testContentOnly: boolean };
export type ReasonVersion = { versionNo: number; fa: string | null; en: string | null; enteredBy: string; enteredAt: string };
export type ReasonText = { code: RejectionReason; inForce: ReasonVersion | null; versions: ReasonVersion[] };

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";
const isTextOrNull = (value: unknown): boolean => value === null || isText(value);
const isTime = (value: unknown): boolean => isText(value) && !Number.isNaN(Date.parse(value));
const isFlag = (value: unknown): boolean => typeof value === "boolean";
const isVersion = (item: { versionNo?: unknown; enteredBy?: unknown; enteredAt?: unknown } | null | undefined): boolean =>
  Boolean(item) && Number.isInteger(item!.versionNo) && isText(item!.enteredBy) && isTime(item!.enteredAt);

const isChange = (item: Partial<IssuanceChange> | null): boolean =>
  Boolean(item) && isText(item!.changeId) && isFlag(item!.enabled) && isText(item!.actorId) && isTime(item!.changedAt);
const isAccount = (item: Partial<AccountVersion> | null | undefined): boolean => isVersion(item) && isTextOrNull(item!.text) && isFlag(item!.testContent);
const isReason = (item: Partial<ReasonVersion> | null | undefined): boolean => isVersion(item) && isTextOrNull(item!.fa) && isTextOrNull(item!.en);

/** Null when any part cannot be read for certain: a command needs all of it. */
export function parseIssuance(body: unknown): Issuance | null {
  const page = body as Partial<Issuance> | null;
  const state = page?.state;
  return page && state && isFlag(state.enabled) && (state.changedAt === null || isTime(state.changedAt)) && isTextOrNull(state.changedBy) &&
    Array.isArray(page.history) && page.history.every(isChange) && isFlag(page.enableAvailable) && isFlag(page.testInvoicesOnly) ? (page as Issuance) : null;
}
export function parseAccountText(body: unknown): AccountText | null {
  const page = body as Partial<AccountText> | null;
  return page && (page.inForce === null || isAccount(page.inForce)) && Array.isArray(page.versions) && page.versions.every(isAccount) && isFlag(page.testContentOnly)
    ? (page as AccountText) : null;
}
export function parseReasonTexts(body: unknown): ReasonText[] | null {
  const items = (body as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return null;
  const found = REJECTION_REASONS.map((code) => (items as Array<Partial<ReasonText> | null>).find((item) => item?.code === code));
  const readable = found.every((item) => Boolean(item) && (item!.inForce === null || isReason(item!.inForce)) && Array.isArray(item!.versions) && item!.versions.every(isReason));
  return readable ? (found as ReasonText[]) : null;
}

/** What the payer reads on their own page while no other text is entered: word for word the texts of the Main application. */
export const OWN_TEXTS: Record<RejectionReason, { fa: string; en: string }> = {
  unreadable: { fa: REASON_LABELS.unreadable, en: "The receipt is not readable." },
  wrong_invoice: { fa: REASON_LABELS.wrong_invoice, en: "The receipt does not belong to this invoice." },
  amount_mismatch: { fa: REASON_LABELS.amount_mismatch, en: "The amount on the receipt does not match the invoice." },
  payment_not_found: { fa: REASON_LABELS.payment_not_found, en: "This payment was not found in the official account." },
  duplicate: { fa: REASON_LABELS.duplicate, en: "This receipt was sent before." },
  other: { fa: REASON_LABELS.other, en: "The receipt was not accepted." },
};

export const ACCOUNT_LIMIT = 2000;
export const REASON_TEXT_LIMIT = 500;
/** The same characters as in the services: they can hide or reorder what is read, such as the digits of an account. */
const HIDDEN = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u061c\u200b\u200d-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/;
export const plainText = (value: string): string => value.replace(/\r\n/g, "\n").trim();
export const hiddenCharacters = (value: string): string | null =>
  (HIDDEN.test(plainText(value)) ? "این متن نویسهٔ نامرئی دارد که می‌تواند عددها را جابه‌جا نشان دهد. متن را پاک کنید و خودتان دوباره بنویسید." : null);

export type AccountForm = { text: string; invented: boolean };
export function accountProblems(form: AccountForm): { text?: string; invented?: string } {
  const text = plainText(form.text) === "" ? "متن را بنویسید." : hiddenCharacters(form.text);
  return { ...(text ? { text } : {}), ...(form.invented ? {} : { invented: "تا تأیید نکنید که متن ساختگی است، ثبت نمی‌شود." }) };
}
export type ReasonForm = { fa: string; en: string };
/** An empty field returns that language to the text of the page. */
export const reasonBody = (form: ReasonForm, expectedVersionNo: number | null): Record<string, string | number | null> =>
  ({ fa: plainText(form.fa) || null, en: plainText(form.en) || null, expectedVersionNo });

const NOT_SET_UP = "این بخش روی این سرور هنوز راه‌اندازی نشده است و چیزی از آن عوض نمی‌شود.";
const CHANGED = "در این میان متن دیگری ثبت شده و متن شما ثبت نشد. متن تازه را ببینید و اگر لازم است دوباره ثبت کنید.";
const ERRORS = new Map<string, string>([
  ["FINANCIAL_COMMAND_DISABLED", NOT_SET_UP],
  ["ADMIN_COMMAND_UNCONFIGURED", NOT_SET_UP],
  ["MARKET_COMMAND_UNAVAILABLE", "سرویس در دسترس نیست و چیزی عوض نشد. کمی بعد دوباره تلاش کنید."],
  ["PERMISSION_LOOKUP_FAILED", "بررسی مجوز ممکن نشد و چیزی عوض نشد."],
  ["SUPER_ADMIN_ONLY", "این بخش فقط برای مدیر ارشد است. چیزی عوض نشد."],
  ["INVOICE_ISSUANCE_PREREQUISITES_OPEN", "صدور صورتحساب را هنوز نمی‌شود روی این سرور روشن کرد. چیزی عوض نشد."],
  ["FEE_ACCOUNT_TEST_CONTENT_REQUIRED", "روی این سرور فقط متن ساختگی پذیرفته می‌شود. چیزی ثبت نشد."],
  ["FEE_ACCOUNT_TEST_CONTENT_REFUSED", "روی این سرور متن ساختگی پذیرفته نمی‌شود. چیزی ثبت نشد."],
  ["FEE_ACCOUNT_TEXT_INVALID", "سرویس این متن را نپذیرفت. طول متن و نویسه‌های آن را بررسی کنید."],
  ["REASON_TEXT_INVALID", "سرویس این متن را نپذیرفت. طول متن و نویسه‌های آن را بررسی کنید."],
  ["FEE_ACCOUNT_TEXT_CHANGED", CHANGED],
  ["REASON_TEXT_CHANGED", CHANGED],
  ["VALIDATION", "درخواست پذیرفته نشد. آنچه وارد کرده‌اید را بررسی کنید."],
  ["VALIDATION_FAILED", "درخواست پذیرفته نشد. آنچه وارد کرده‌اید را بررسی کنید."],
]);
/** For an answer that proves that nothing was changed; an unknown outcome has the notice of the page. */
export const settingsError = (code: string | null, status: number): string =>
  (code !== null && ERRORS.get(code)) || (status === 503 ? "سرویس در دسترس نیست و چیزی عوض نشد. کمی بعد دوباره تلاش کنید." : `درخواست پذیرفته نشد (${status}).`);
export const SETTINGS_WORDS = {
  forbidden: "این بخش فقط برای مدیر ارشد است.", missing: "این بخش روی این سرور پیدا نشد.",
  codes: new Map<string, string>([["FINANCIAL_COMMAND_DISABLED", NOT_SET_UP], ["ADMIN_COMMAND_UNCONFIGURED", NOT_SET_UP]]),
};
