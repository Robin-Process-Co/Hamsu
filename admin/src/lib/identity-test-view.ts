import type { StatusTone } from "../components/ui/Status";
import { addProblems } from "./test-account-view";

/**
 * The limited time in which one person's own identity may be checked on Test/Stage (kyc-eligibility.md §14.3): types, words
 * and the checks before a command is sent. identity-service decides who may have one and whether it has an effect.
 */
export type IdentityTest = {
  id: string; userAccountId: string; reason: string;
  /** Where price and limit are approved, in the words of the operator. */
  costApproval: string;
  /** Neither ended nor expired. Whether it has an effect depends on `open` too. */
  current: boolean;
  openedBy: string; openedAt: string; endsAt: string;
  endedBy: string | null; endedAt: string | null; endReason: string | null;
  asked: Array<{ step: string; at: string }>;
};
export type IdentityTestList = { open: boolean; maxHours: number; steps: string[]; entries: IdentityTest[] };
/** With the time of the reading, by the clock of this computer: a step may be asked at any moment after it. */
export type IdentityTestReading = IdentityTestList & { readAt: string };

/** The server returns no more entries than this, newest first. */
export const LIST_LIMIT = 50;
export const COST_LIMIT = 300;
/** Under every text that is written here: the record is never changed or removed. */
export const KEPT = "اطلاعات شخصی هیچ‌کس را ننویسید. این متن برای همیشه می‌ماند و بعداً عوض نمی‌شود.";
const HOURS = [1, 2, 4, 8, 12, 24];
/** The choices for the duration that this server accepts. */
export const hourChoices = (maxHours: number): number[] => HOURS.filter((hours) => hours <= maxHours);

const STEPS = new Map<string, string>([
  ["mobile_match", "تطبیق شمارهٔ همراه با کد ملی"],
  ["identity_video", "ویدئوی هویت"],
  ["identity_inquiry", "استعلام هویت"],
]);
export const stepName = (step: string): string => STEPS.get(step) ?? "مرحلهٔ دیگر";

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";
const isTime = (value: unknown): value is string => isText(value) && !Number.isNaN(Date.parse(value));

/** Null when anything cannot be read for certain: a question that was asked must never look as if it was not. */
export function parseIdentityTests(body: unknown): IdentityTestList | null {
  const list = body as Partial<IdentityTestList> | null;
  if (!list || typeof list.open !== "boolean" || !Number.isInteger(list.maxHours)) return null;
  if (!Array.isArray(list.steps) || !list.steps.every(isText) || !Array.isArray(list.entries)) return null;
  const readable = list.entries.every((entry: Partial<IdentityTest> | null) =>
    entry && isText(entry.id) && isText(entry.userAccountId) && isText(entry.reason) && isText(entry.costApproval) && typeof entry.current === "boolean" &&
    isText(entry.openedBy) && isTime(entry.openedAt) && isTime(entry.endsAt) &&
    (entry.endedAt === null ? entry.endedBy === null && entry.endReason === null : isTime(entry.endedAt) && isText(entry.endedBy) && isText(entry.endReason)) &&
    Array.isArray(entry.asked) && entry.asked.every((question) => question && isText(question.step) && isTime(question.at)));
  return readable ? (list as IdentityTestList) : null;
}

export function readIdentityTests(body: unknown): IdentityTestReading | null {
  const list = parseIdentityTests(body);
  return list && { ...list, readAt: new Date().toISOString() };
}

/** How long until the page reads again because the open entry ends. If this computer's clock is ahead, the server is not asked without a pause. */
export function untilNextRead(endsAt: string, now: number): number {
  const left = Date.parse(endsAt) - now;
  return left > 0 ? left + 1000 : 30_000;
}

export function testState(entry: IdentityTest): { text: string; tone: StatusTone } {
  if (entry.endedAt !== null) return { text: "بسته شد", tone: "plain" };
  return entry.current ? { text: "باز است", tone: "wait" } : { text: "مهلت تمام شد", tone: "plain" };
}
/** When the step was first asked in this entry, or null. It says nothing about the answer. */
export const askedAt = (entry: IdentityTest, step: string): string | null => entry.asked.find((question) => question.step === step)?.at ?? null;

const ERRORS = new Map<string, string>([
  ["SUPER_ADMIN_ONLY", "این بخش فقط برای مدیر ارشد است."],
  ["IDENTITY_TESTS_CLOSED", "این امکان روی این سرور خاموش است و نوبتی باز نشد."],
  ["IDENTITY_TEST_RUNNING", "یک نوبت از پیش باز است و نوبت تازه‌ای باز نشد. آن را در «نوبت جاری» ببینید."],
  ["IDENTITY_TEST_REFUSED", "این حساب پذیرفته نشد. یا حساب شخص ایرانی نیست، یا زمانی در فهرست حساب‌های آزمایشی بوده، یا با متن‌های آزمایشی ثبت‌نام کرده است."],
  ["IDENTITY_TEST_LIMIT", "این حساب در ۳۰ روز گذشته سه نوبت داشته که در هیچ‌کدام چیزی پرسیده نشده است. نوبت تازه‌ای باز نشد."],
  ["IDENTITY_TEST_ASKED", "در ۳۰ روز گذشته یا پرسشی دربارهٔ این حساب فرستاده شده، یا هر دو کد پیامکی آن مصرف شده است. نوبت تازه‌ای باز نشد."],
  ["IDENTITY_TEST_NO_SMS", "این حساب پذیرفته نشد، چون این سرور به آن پیامک نمی‌فرستد و احراز هویت کامل نمی‌شد. یا ایمیل آن از ایمیل‌های آزمایشی است، یا فهرست ایمیل‌های آزمایشی این سرور خالی یا نادرست است."],
  ["IDENTITY_TEST_ENDED", "این نوبت پیش‌تر پایان یافته است و چیزی عوض نشد."],
  ["IDENTITY_TEST_NOT_FOUND", "این نوبت پیدا نشد و چیزی عوض نشد."],
  ["ACCOUNT_NOT_ACTIVE", "این حساب فعال نیست و نوبتی باز نشد."],
  ["ACCOUNT_NOT_FOUND", "حسابی با این شناسه پیدا نشد."],
  ["VALIDATION", "درخواست پذیرفته نشد. شناسه، مدت، محل تأیید هزینه و دلیل را بررسی کنید."],
]);
/** For an answer that proves that nothing was changed; an unknown outcome has the notice of the page. */
export const identityTestError = (code: string | null, status: number): string =>
  (code !== null && ERRORS.get(code)) || (status === 503 ? "سرویس در دسترس نیست و چیزی عوض نشد. کمی بعد دوباره تلاش کنید." : `درخواست پذیرفته نشد (${status}).`);

export function openProblems(account: string, cost: string, reason: string): { account?: string; cost?: string; reason?: string } {
  return { ...addProblems(account, reason), ...(cost.trim() === "" ? { cost: "محل تأیید هزینه را بنویسید." } : {}) };
}
