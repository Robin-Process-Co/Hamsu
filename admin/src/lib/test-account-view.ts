import type { StatusTone } from "../components/ui/Status";

/**
 * Test accounts of Test/Stage (Decisions D-299, D-362): types, words and the checks before a command is sent.
 * identity-service decides who may be listed, and whether the list has an effect on its server.
 */
export type TestAccount = {
  id: string; userAccountId: string; reason: string;
  /** Neither ended nor expired. Whether it has an effect depends on `open` too. */
  current: boolean;
  addedBy: string; addedAt: string; endsAt: string;
  testVerifiedBy: string | null; testVerifiedAt: string | null; testVerifyReason: string | null;
  endedBy: string | null; endedAt: string | null; endReason: string | null;
};
export type TestAccountList = { open: boolean; maxDays: number; entries: TestAccount[] };

/** The server returns no more entries than this, newest first. */
export const LIST_LIMIT = 200;
export const REASON_LIMIT = 2000;
const DAYS = [1, 7, 14, 30];
/** The choices for the duration that this server accepts. */
export const dayChoices = (maxDays: number): number[] => DAYS.filter((days) => days <= maxDays);

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";
const isTime = (value: unknown): value is string => isText(value) && !Number.isNaN(Date.parse(value));
const isTextOrNull = (value: unknown): boolean => value === null || isText(value);
/** A step is recorded whole or not at all. */
const isStep = (by: unknown, at: unknown, why: unknown): boolean => (at === null ? by === null && why === null : isTime(at) && isText(by) && isTextOrNull(why));

/** Null when any entry cannot be read for certain: a test account must never look like something else. */
export function parseTestAccounts(body: unknown): TestAccountList | null {
  const list = body as Partial<TestAccountList> | null;
  if (!list || typeof list.open !== "boolean" || !Number.isInteger(list.maxDays) || !Array.isArray(list.entries)) return null;
  const readable = list.entries.every((entry: Partial<TestAccount> | null) =>
    entry && isText(entry.id) && isText(entry.userAccountId) && isText(entry.reason) && typeof entry.current === "boolean" &&
    isText(entry.addedBy) && isTime(entry.addedAt) && isTime(entry.endsAt) &&
    isStep(entry.testVerifiedBy, entry.testVerifiedAt, entry.testVerifyReason) && isStep(entry.endedBy, entry.endedAt, entry.endReason));
  return readable ? (list as TestAccountList) : null;
}

/** Never the mark of a real verification: a test verification says nothing about a person. */
export function entryState(entry: TestAccount): { text: string; tone: StatusTone } {
  if (entry.endedAt !== null) return { text: "پایان داده شد", tone: "plain" };
  if (!entry.current) return { text: "مهلت تمام شد", tone: "plain" };
  return entry.testVerifiedAt !== null ? { text: "تأیید آزمایشی شد", tone: "plain" } : { text: "منتظر تأیید آزمایشی", tone: "wait" };
}
export const shortId = (id: string): string => id.slice(0, 8);

/** The codes that say that the entry, or the server, is no longer as the page shows it. */
export const STALE_CODES = ["TEST_ACCOUNT_ENDED", "TEST_ACCOUNT_VERIFIED", "TEST_ACCOUNTS_CLOSED"] as const;

const ERRORS = new Map<string, string>([
  ["SUPER_ADMIN_ONLY", "این بخش فقط برای مدیر ارشد است."],
  ["TEST_ACCOUNTS_CLOSED", "حساب‌های آزمایشی روی این سرور بسته است و چیزی ثبت نشد."],
  ["TEST_ACCOUNT_LISTED", "این حساب همین حالا در فهرست جاری است و چیزی عوض نشد."],
  ["TEST_ACCOUNT_REFUSED", "این حساب پذیرفته نشد. یا ایمیل آن از ایمیل‌های آزمایشی این سرور نیست، یا با متن‌های آزمایشی ثبت‌نام نکرده است، یا احراز هویت آن شروع شده و شاید به شخصی واقعی تعلق داشته باشد."],
  ["TEST_ACCOUNT_ENDED", "این مورد پیش‌تر پایان یافته است و چیزی عوض نشد."],
  ["TEST_ACCOUNT_VERIFIED", "تأیید آزمایشی این حساب پیش‌تر ثبت شده است و چیزی عوض نشد."],
  ["TEST_VERIFICATION_PERSONS_ONLY", "تأیید آزمایشی فقط برای حساب شخص ممکن است. این حساب متعلق به شرکت است."],
  ["ACCOUNT_NOT_ACTIVE", "ثبت‌نام این حساب کامل نیست یا حساب فعال نیست. چیزی ثبت نشد."],
  ["ACCOUNT_NOT_FOUND", "حسابی با این شناسه پیدا نشد."],
  ["TEST_ACCOUNT_NOT_FOUND", "این مورد در فهرست پیدا نشد."],
  ["VALIDATION", "درخواست پذیرفته نشد. شناسه، مدت و دلیل را بررسی کنید."],
]);
/** For an answer that proves that nothing was changed; an unknown outcome has the notice of the page. */
export const testAccountError = (code: string | null, status: number): string =>
  (code !== null && ERRORS.get(code)) || (status === 503 ? "سرویس در دسترس نیست و چیزی عوض نشد. کمی بعد دوباره تلاش کنید." : `درخواست پذیرفته نشد (${status}).`);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const reasonProblem = (reason: string): string | undefined => (reason.trim() === "" ? "دلیل را بنویسید." : undefined);
export function addProblems(account: string, reason: string): { account?: string; reason?: string } {
  const found: { account?: string; reason?: string } = {};
  if (!UUID.test(account.trim())) found.account = "شناسهٔ کامل حساب را وارد کنید؛ ۳۶ نویسه با خط تیره.";
  const why = reasonProblem(reason);
  if (why) found.reason = why;
  return found;
}
