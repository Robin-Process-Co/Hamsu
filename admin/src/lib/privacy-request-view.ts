/**
 * Requests of people about their own data (Decision D-350): types, words and the checks before a step is sent.
 * identity-service decides who may read and answer them. A step records a word; it discloses, changes and deletes nothing.
 */
import type { StatusTone } from "../components/ui/Status";

export const PRIVACY_TYPE_LABELS = {
  access: "دیدن اطلاعات", copy: "دریافت نسخهٔ اطلاعات", correction: "اصلاح اطلاعات", account_closure: "بستن حساب", deletion: "حذف اطلاعات",
} as const;
export const PRIVACY_STATUS_LABELS = { received: "در انتظار بررسی", in_review: "در حال بررسی", answered: "پاسخ داده شد", declined: "پذیرفته نشد" } as const;
export type PrivacyType = keyof typeof PRIVACY_TYPE_LABELS;
export type PrivacyStatus = keyof typeof PRIVACY_STATUS_LABELS;
export const PRIVACY_STATUS_TONES: Record<PrivacyStatus, StatusTone> = { received: "wait", in_review: "wait", answered: "good", declined: "bad" };

export type PrivacyRow = { id: string; reference: string; type: PrivacyType; status: PrivacyStatus; createdAt: string };
export type PrivacyList = { total: number; requests: PrivacyRow[] };
export type PrivacyEvent = { status: PrivacyStatus; operatorId: string; answer: string | null; authorityCheck: string | null; at: string };
export type PrivacyDetail = PrivacyRow & { description: string; userAccountId: string; events: PrivacyEvent[] };
export type PrivacyResult = "answer" | "decline";
export const ANSWER_LIMIT = 4000;
export const CHECK_LIMIT = 1000;

const ERRORS: Record<string, string> = {
  SUPER_ADMIN_ONLY: "این بخش فقط برای مدیر ارشد است.",
  PRIVACY_REQUEST_CHANGED: "وضعیت این درخواست در این میان عوض شده و چیزی ثبت نشد. وضعیت کنونی در همین صفحه آمده است.",
  PRIVACY_REQUEST_NOT_FOUND: "این درخواست پیدا نشد.",
  VALIDATION: "ثبت نشد. متن پاسخ و شرح بررسی هویت را بازبینی کنید.",
};
/** For an answer that proves that nothing was changed; an unknown outcome has the notice of the page. */
export const privacyError = (code: string | null, status: number): string =>
  (code && Object.prototype.hasOwnProperty.call(ERRORS, code) && ERRORS[code]) || (status === 503 ? "سرویس در دسترس نیست و چیزی عوض نشد. کمی بعد دوباره تلاش کنید." : `درخواست پذیرفته نشد (${status}).`);

/** What is missing before the question is asked. A refusal needs no check of the person's authority. */
export function privacyProblems(result: PrivacyResult | "", answer: string, check: string): { result?: string; answer?: string; check?: string } {
  return {
    ...(result ? {} : { result: "نتیجه را انتخاب کنید." }),
    ...(answer.trim() ? {} : { answer: "متن پاسخ را بنویسید." }),
    ...(result === "answer" && !check.trim() ? { check: "بنویسید هویت درخواست‌کننده چگونه بررسی شد." } : {}),
  };
}

const has = (words: object, value: unknown): boolean => typeof value === "string" && Object.prototype.hasOwnProperty.call(words, value);
const isText = (value: unknown): value is string => typeof value === "string" && value !== "";
const isRow = (row: Partial<PrivacyRow> | null): boolean =>
  Boolean(row) && isText(row?.id) && isText(row?.reference) && has(PRIVACY_TYPE_LABELS, row?.type) && has(PRIVACY_STATUS_LABELS, row?.status) && isText(row?.createdAt);
const isTextOrNull = (value: unknown): boolean => value === null || typeof value === "string";

/** Null when any row cannot be read for certain, so no request is left out unseen. */
export function parsePrivacyList(body: unknown): PrivacyList | null {
  const list = body as Partial<PrivacyList> | null;
  if (!list || !Array.isArray(list.requests) || !Number.isInteger(list.total) || !list.requests.every(isRow)) return null;
  return list as PrivacyList;
}

export function parsePrivacyDetail(body: unknown): PrivacyDetail | null {
  const detail = body as Partial<PrivacyDetail> | null;
  if (!detail || !isRow(detail) || typeof detail.description !== "string" || !isText(detail.userAccountId) || !Array.isArray(detail.events)) return null;
  const readable = detail.events.every((event: Partial<PrivacyEvent> | null) =>
    event && has(PRIVACY_STATUS_LABELS, event.status) && isText(event.operatorId) && isTextOrNull(event.answer) && isTextOrNull(event.authorityCheck) && isText(event.at));
  return readable ? (detail as PrivacyDetail) : null;
}
