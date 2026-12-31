/**
 * Requests to correct whether an account is Iranian or not (Decision D-348): words and the checks before a step is sent.
 * identity-service decides. An approval makes the change at once and starts the verification again.
 */
import type { StatusTone } from "../components/ui/Status";
import { ACCOUNT_CATEGORY_LABELS } from "./admin-labels";

export const CATEGORY_STATUS_LABELS = { received: "در انتظار بررسی", in_review: "در حال بررسی", approved: "تأیید شد", declined: "پذیرفته نشد" } as const;
export type CategoryStatus = keyof typeof CATEGORY_STATUS_LABELS;
export const CATEGORY_STATUS_TONES: Record<CategoryStatus, StatusTone> = { received: "wait", in_review: "wait", approved: "good", declined: "bad" };
type Person = "iranian_individual" | "non_iranian_individual";

export type CategoryRow = { id: string; reference: string; status: CategoryStatus; currentCategory: Person; targetCategory: Person; createdAt: string };
export type CategoryEvent = { status: CategoryStatus; operatorId: string; answer: string | null; evidenceCheck: string | null; at: string };
export type CategoryDetail = CategoryRow & {
  userAccountId: string; reason: string; evidence: string;
  details: { firstName?: string; lastName?: string; nationalIdMasked?: string; mobileMasked?: string; nationality?: string };
  party: { restrictions: string[]; feeDebt: string | null } | null;
  cases: Array<{ id: string; caseKind: string; status: string }>;
  changes: Array<{ from: string; to: string; byRequest: boolean; at: string }>;
  events: CategoryEvent[];
};
export type CategoryResult = "approve" | "decline";
export const ANSWER_LIMIT = 4000;
export const CHECK_LIMIT = 1000;

export const categoryWord = (category: string): string =>
  Object.prototype.hasOwnProperty.call(ACCOUNT_CATEGORY_LABELS, category) ? ACCOUNT_CATEGORY_LABELS[category] : `ناشناخته (${category})`;
export const changeWords = (row: { currentCategory: string; targetCategory: string }): string => `از ${categoryWord(row.currentCategory)} به ${categoryWord(row.targetCategory)}`;

const RESTRICTIONS: Record<string, string> = { IDENTITY_EXPIRED: "اعتبار گذرنامه تمام شده است", IDENTITY_REVOKED: "تأیید هویت پس گرفته شده است" };
export const restrictionWord = (code: string): string => (Object.prototype.hasOwnProperty.call(RESTRICTIONS, code) ? RESTRICTIONS[code] : `محدودیت ناشناخته (${code})`);
/** Only an overdue fee is known here: its absence says nothing about other debts or commitments. */
export const feeWord = (code: string | null): string =>
  code === null ? "کارمزد سررسیدگذشته‌ای ثبت نشده است" : code === "FEE_DEBT_OVERDUE" ? "کارمزد سررسیدگذشته دارد" : "وضعیت کارمزد خوانده نشد";

const ERRORS: Record<string, string> = {
  SUPER_ADMIN_ONLY: "این بخش فقط برای مدیر ارشد است.",
  CATEGORY_REQUEST_CHANGED: "وضعیت این درخواست در این میان عوض شده و چیزی ثبت نشد. وضعیت کنونی در همین صفحه آمده است.",
  CATEGORY_REQUEST_NOT_FOUND: "این درخواست پیدا نشد.",
  CATEGORY_CHANGED: "نوع حساب پس از فرستادن این درخواست عوض شده است و چیزی ثبت نشد. تأیید دوباره هم پذیرفته نمی‌شود؛ درخواست را با توضیح نپذیرید. تغییر تازه در «وضعیت این حساب» آمده است.",
  CATEGORY_CORRECTION_NOT_POSSIBLE: "نوع این حساب را نمی‌توان عوض کرد و چیزی ثبت نشد. وضعیت حساب کاربر را ببینید.",
  DUPLICATE_IDENTIFIER: "کد ملی یا موبایل این درخواست برای حساب دیگری ثبت شده است. نوع حساب عوض نشد و درخواست باز ماند.",
  IRANIAN_PATH_REQUIRED: "تابعیت ایرانی این شخص پیش‌تر تأیید شده است و حساب او ایرانی می‌ماند. نوع حساب عوض نشد و درخواست باز ماند.",
  VALIDATION: "ثبت نشد. متن پاسخ و شرح بررسی مدرک را بازبینی کنید.",
};
/** Refusals that say that the account is no longer what the page shows. The request itself is still open. */
export const accountMoved = (code: string | null): boolean => code === "CATEGORY_CHANGED" || code === "CATEGORY_CORRECTION_NOT_POSSIBLE";
/** For an answer that proves that nothing was changed; an unknown outcome has the notice of the page. */
export const categoryError = (code: string | null, status: number): string =>
  (code && Object.prototype.hasOwnProperty.call(ERRORS, code) && ERRORS[code]) || (status === 503 ? "سرویس در دسترس نیست و چیزی عوض نشد. کمی بعد دوباره تلاش کنید." : `درخواست پذیرفته نشد (${status}).`);

/** What is missing before the question is asked. Only an approval states which evidence was checked. */
export function categoryProblems(result: CategoryResult | "", answer: string, check: string): { result?: string; answer?: string; check?: string } {
  return {
    ...(result ? {} : { result: "نتیجه را انتخاب کنید." }),
    ...(answer.trim() ? {} : { answer: "متن پاسخ را بنویسید." }),
    ...(result === "approve" && !check.trim() ? { check: "بنویسید کدام مدرک و چگونه بررسی شد." } : {}),
  };
}

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";
const isTextOrNull = (value: unknown): boolean => value === null || typeof value === "string";
const isStatus = (value: unknown): boolean => typeof value === "string" && Object.prototype.hasOwnProperty.call(CATEGORY_STATUS_LABELS, value);
const isPerson = (value: unknown): boolean => value === "iranian_individual" || value === "non_iranian_individual";
const every = <T>(list: unknown, holds: (item: Partial<T>) => boolean): boolean =>
  Array.isArray(list) && list.every((item) => Boolean(item) && typeof item === "object" && holds(item as Partial<T>));
const isRow = (row: Partial<CategoryRow>): boolean =>
  isText(row.id) && isText(row.reference) && isStatus(row.status) && isPerson(row.currentCategory) && isPerson(row.targetCategory) && isText(row.createdAt);

/** Null when any row cannot be read for certain, so no request is left out unseen. */
export function parseCategoryList(body: unknown): { total: number; requests: CategoryRow[] } | null {
  const list = body as { total?: unknown; requests?: unknown } | null;
  return list && Number.isInteger(list.total) && every<CategoryRow>(list.requests, isRow) ? (list as { total: number; requests: CategoryRow[] }) : null;
}

export function parseCategoryDetail(body: unknown): CategoryDetail | null {
  const detail = body as Partial<CategoryDetail> | null;
  if (!detail || !isRow(detail) || !isText(detail.userAccountId) || typeof detail.reason !== "string" || typeof detail.evidence !== "string") return null;
  const { details, party } = detail;
  // What the person gave for the new category; without it nobody could decide.
  const given = Boolean(details) && (detail.targetCategory === "iranian_individual"
    ? [details?.firstName, details?.lastName, details?.nationalIdMasked, details?.mobileMasked].every(isText)
    : /^[A-Z]{2}$/.test(details?.nationality ?? ""));
  const known = party === null || (Boolean(party) && Array.isArray(party?.restrictions) && party.restrictions.every(isText) && isTextOrNull(party.feeDebt));
  const readable = given && known
    && every<CategoryDetail["cases"][number]>(detail.cases, (item) => isText(item.id) && isText(item.caseKind) && isText(item.status))
    && every<CategoryDetail["changes"][number]>(detail.changes, (item) => isText(item.from) && isText(item.to) && typeof item.byRequest === "boolean" && isText(item.at))
    && every<CategoryEvent>(detail.events, (item) => isStatus(item.status) && isText(item.operatorId) && isTextOrNull(item.answer) && isTextOrNull(item.evidenceCheck) && isText(item.at));
  return readable ? (detail as CategoryDetail) : null;
}
