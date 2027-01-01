import type { StatusTone } from "../components/ui/Status";

/**
 * Events that a service could not apply, and the command that applies one of them again (D-208, operations-runbooks.md §3.4):
 * types, words and the checks before a command is sent. The service alone decides what may be applied again.
 */
export type DeadLetter = {
  /** Null, like the three below, when the message is not a readable event. */
  eventId: string | null; eventType: string | null; aggregateId: string | null; eventTime: string | null;
  deadAt: string | null; deadReason: string | null; sha256: string;
  /** Equal messages that stand for this one. */
  copies: number;
  /** Null when it may be applied again; otherwise the code of the reason why not. */
  refusal: string | null;
};
export type DeadLetterList = { readAt: string; letters: DeadLetter[] };

const STATES = ["requested", "expired", "applied", "already_applied", "no_effect", "refused", "unknown"] as const;
export type ReplayRequest = {
  commandId: string; eventId: string; eventType: string; aggregateId: string; eventTime: string; sha256: string; reason: string;
  requestedBy: string; requestedAt: string; confirmBy: string; confirmedAt: string | null;
  state: (typeof STATES)[number]; endedAt: string | null;
  /** True when the message has left the queue. */
  removed: boolean;
};
export type ReplayRequestList = { open: boolean; commands: ReplayRequest[] };

/** The services with such a queue. Each has its own queue, its own requests and its own setting. */
export const DEAD_LETTER_SERVICES = ["opportunity", "competition"] as const;
export type DeadLetterService = (typeof DEAD_LETTER_SERVICES)[number];
/** What an event of the service is applied to, and where its state is seen. Both pages have the id of the opportunity in their address. */
export const PLACES: Record<DeadLetterService, { service: string; record: string; path: string }> = {
  opportunity: { service: "فرصت‌ها", record: "فرصت", path: "/marketplace/opportunities" },
  competition: { service: "رقابت‌ها", record: "رقابت", path: "/marketplace/competitions" },
};

/**
 * The competitions know a cancellation only when its event reached them. Before an event that opens a competition is
 * applied again, the opportunity itself has to be looked at.
 */
export const needsOpportunityLook = (service: DeadLetterService, eventType: string): boolean =>
  service === "competition" && (eventType === "opportunity.published" || eventType === "opportunity.activated");

/** The service returns no more requests than this, newest first. */
export const REQUEST_LIMIT = 50;
export const REASON_MIN = 10;
export const REASON_MAX = 2000;

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";
const isTime = (value: unknown): value is string => isText(value) && !Number.isNaN(Date.parse(value));
const orNull = (check: (value: unknown) => boolean, value: unknown): boolean => value === null || check(value);

/** Null when anything cannot be read for certain: an event that is refused must never look as if it could be applied. */
export function parseDeadLetters(body: unknown): DeadLetterList | null {
  const list = body as Partial<DeadLetterList> | null;
  if (!list || !isTime(list.readAt) || !Array.isArray(list.letters)) return null;
  const readable = list.letters.every((letter: Partial<DeadLetter> | null) =>
    letter && isText(letter.sha256) && Number.isInteger(letter.copies) && orNull(isText, letter.deadReason) && orNull(isTime, letter.deadAt) &&
    orNull(isText, letter.eventId) && orNull(isText, letter.eventType) && orNull(isText, letter.aggregateId) && orNull(isTime, letter.eventTime) &&
    (letter.refusal === null ? isText(letter.eventId) && isText(letter.eventType) && isText(letter.aggregateId) && isTime(letter.eventTime) : isText(letter.refusal)));
  return readable ? (list as DeadLetterList) : null;
}

export function parseReplayRequest(body: unknown): ReplayRequest | null {
  const entry = body as Partial<ReplayRequest> | null;
  return entry && [entry.commandId, entry.eventId, entry.eventType, entry.aggregateId, entry.sha256, entry.reason, entry.requestedBy].every(isText) &&
    [entry.eventTime, entry.requestedAt, entry.confirmBy].every(isTime) && orNull(isTime, entry.confirmedAt) && orNull(isTime, entry.endedAt) &&
    STATES.some((state) => state === entry.state) && typeof entry.removed === "boolean" ? (entry as ReplayRequest) : null;
}
export function parseReplayRequests(body: unknown): ReplayRequestList | null {
  const list = body as Partial<ReplayRequestList> | null;
  if (!list || typeof list.open !== "boolean" || !Array.isArray(list.commands)) return null;
  return list.commands.every((entry) => parseReplayRequest(entry) !== null) ? (list as ReplayRequestList) : null;
}

/** What the record is about, whatever stands in the queue beside it. */
type Named = { eventId: string | null; sha256: string };
export const sameEvent = (a: Named, b: Named): boolean => a.eventId === b.eventId && a.sha256 === b.sha256;
/** The request for this event that still waits for its confirmation. */
export const waitingRequest = (letter: Named, requests: readonly ReplayRequest[]): ReplayRequest | null =>
  requests.find((entry) => entry.state === "requested" && sameEvent(entry, letter)) ?? null;
/**
 * True when an earlier run of this event has no known end and no later one settled it. The queue may answer as before, and
 * the service may still be at work on the event, so nothing but the state of the opportunity says what became of it. A later
 * request that waits, expired or was refused says nothing about the run before it. `requests` is newest first.
 */
export const endUnknown = (letter: Named, requests: readonly ReplayRequest[]): boolean =>
  requests.find((entry) => sameEvent(entry, letter) && !["requested", "expired", "refused"].includes(entry.state))?.state === "unknown";

const EVENTS = new Map<string, string>([
  ["competition.allocation_started", "آغاز تخصیص در رقابت"],
  ["competition.closed_no_winner", "پایان رقابت بدون برنده"],
  ["competition.closed_allocated", "پایان رقابت با تخصیص"],
  ["competition.remainder_requested", "درخواست انتشار مقدار باقی‌مانده"],
  ["opportunity.published", "انتشار فرصت"],
  ["opportunity.activated", "فعال شدن فرصت"],
  ["opportunity.cancelled", "لغو فرصت"],
  ["opportunity.participant_compliance_changed", "تغییر وضعیت الزامات شرکت‌کننده"],
  ["config.published", "انتشار پیکربندی"],
]);
/** The types whose record is an opportunity, when the service could read it. */
const OF_OPPORTUNITY = ["competition.allocation_started", "competition.closed_no_winner", "competition.closed_allocated",
  "opportunity.published", "opportunity.activated", "opportunity.cancelled", "opportunity.participant_compliance_changed"];
export const isOfOpportunity = (letter: Pick<DeadLetter, "eventType" | "refusal">): boolean =>
  letter.eventType !== null && OF_OPPORTUNITY.includes(letter.eventType) && letter.refusal !== "DEAD_LETTER_UNREADABLE";
export const eventName = (eventType: string | null): string => (eventType === null ? "پیام ناخوانا" : EVENTS.get(eventType) ?? "رویداد دیگر");

const CAUSES = new Map<string, string>([
  ["rejected", "سرویس آن را نپذیرفت"],
  ["expired", "مهلت ماندن در صف تمام شد"],
  ["maxlen", "صف پر بود"],
  ["delivery_limit", "پس از چند بار تحویل اجرا نشد"],
]);
export const causeName = (deadReason: string | null): string => (deadReason !== null && CAUSES.get(deadReason)) || "نامشخص";

const REFUSALS = new Map<string, string>([
  ["DEAD_LETTER_UNREADABLE", "این پیام خوانا نیست یا رکورد آن معلوم نیست. دوباره اجرا نمی‌شود."],
  ["DEAD_LETTER_FINANCIAL", "رویداد مالی هرگز دوباره اجرا نمی‌شود."],
  ["DEAD_LETTER_NOT_ALLOWED", "این نوع رویداد دوباره اجرا نمی‌شود."],
  ["DEAD_LETTER_AMBIGUOUS", "پیام دیگری با همین شناسه و محتوای متفاوت در صف است. هیچ‌کدام اجرا نمی‌شود."],
  ["DEAD_LETTER_ORDER", "رویداد دیگری از همین رکورد باید پیش از این اجرا شود."],
  ["DEAD_LETTER_TOO_LATE", "زمانی که این رویداد معنا داشت گذشته است. دوباره اجرا نمی‌شود."],
]);
/** Not a refusal for good: the service could not look it up just now. */
const NOT_CHECKED = "DEAD_LETTER_NOT_CHECKED";
/** A reason this page does not know is still a refusal. */
export const refusalText = (refusal: string): string =>
  refusal === NOT_CHECKED ? "اکنون نمی‌توان بررسی کرد که این رویداد قابل اجرای دوباره است یا نه. کمی بعد صف را دوباره بخوانید." : REFUSALS.get(refusal) ?? "سرویس اجرای دوبارهٔ این رویداد را نمی‌پذیرد.";
export const refusalState = (refusal: string): { text: string; tone: StatusTone } =>
  refusal === NOT_CHECKED ? { text: "بررسی نشد", tone: "unsure" } : { text: "اجرا نمی‌شود", tone: "plain" };

/** `record`: what the service applies its events to, in words. */
export function requestState(entry: Pick<ReplayRequest, "state" | "removed">, record: string): { text: string; tone: StatusTone; meaning: string } {
  const queue = entry.removed ? "پیام از صف برداشته شد." : "پیام هنوز در صف است و ماندن آن زیانی ندارد.";
  switch (entry.state) {
    case "requested": return { text: "منتظر تأیید", tone: "wait", meaning: "هنوز چیزی اجرا نشده است." };
    case "expired": return { text: "مهلت تأیید گذشت", tone: "plain", meaning: "با این درخواست چیزی اجرا نشد. برای اجرا درخواست تازه‌ای لازم است." };
    case "applied": return { text: "اجرا شد", tone: "good", meaning: `سرویس رویداد را اجرا کرد. ${queue}` };
    case "already_applied": return { text: "پیش‌تر اجرا شده بود", tone: "plain", meaning: `رویداد دوباره اجرا نشد. ${queue}` };
    case "no_effect": return { text: "بی‌اثر بود", tone: "plain", meaning: `سرویس رویداد را پذیرفت، ولی چیزی در ${record} عوض نشد؛ مثلاً چون پیش‌تر لغو یا بسته شده بود. ${queue}` };
    case "refused": return { text: "اجرا نشد", tone: "bad", meaning: "رویداد اجرا نشد. پیام در صف مانده است." };
    default: return { text: "نتیجه نامشخص", tone: "unsure", meaning: `اجرا آغاز شد، ولی پایان آن روشن نیست. شاید تغییر انجام شده باشد. پیش از هر کار دیگری وضعیت ${record} را ببینید.` };
  }
}

/** About this one attempt: an earlier one, even for the same request, may have been applied or may still run. */
const NOTHING = "این تلاش چیزی را اجرا نکرد.";
const ERRORS = new Map<string, string>([
  ["SUPER_ADMIN_ONLY", "این بخش فقط برای مدیر ارشد است."],
  ["DEAD_LETTER_REPLAY_CLOSED", `اجرای دوباره روی این سرور خاموش است. ${NOTHING}`],
  ["DEAD_LETTERS_BUSY", `صف همین حالا مشغول است. ${NOTHING} چند لحظه بعد دوباره تلاش کنید.`],
  ["DEAD_LETTERS_TOO_MANY", `در صف بیش از ۵۰۰ پیام است و از این صفحه خوانده نمی‌شود. ${NOTHING} علت این انباشت باید بررسی شود.`],
  ["DEAD_LETTER_QUEUE_ABSENT", `صف رویدادهای ناموفق روی این سرور پیدا نشد. ${NOTHING}`],
  ["DEAD_LETTERS_UNAVAILABLE", `صف خوانده نشد. ${NOTHING} کمی بعد دوباره تلاش کنید.`],
  ["DEAD_LETTER_CHANGED", `این پیام دیگر به شکلی که دیده بودید در صف نیست. ${NOTHING}`],
  ["DEAD_LETTER_COMMAND_NOT_FOUND", `این درخواست پیدا نشد. ${NOTHING}`],
  ["DEAD_LETTER_COMMAND_OF_ANOTHER", `فقط همان کسی که درخواست را ثبت کرده می‌تواند آن را تأیید کند. ${NOTHING}`],
  ["DEAD_LETTER_COMMAND_USED", "این درخواست پیش‌تر تأیید شده است و دوباره اجرا نمی‌شود. نتیجه را در همین فهرست ببینید."],
  ["DEAD_LETTER_COMMAND_EXPIRED", `مهلت تأیید این درخواست گذشته است. ${NOTHING}`],
  ["DEAD_LETTER_NOT_APPLIED", "رویداد اجرا نشد. پیام در صف مانده است."],
  ["REASON_REQUIRED", "درخواست ثبت نشد. دلیل باید ۱۰ تا ۲۰۰۰ نویسه باشد."],
  ["VALIDATION", "درخواست پذیرفته نشد. دلیل را بررسی کنید."],
]);
/** Words for a reading that fails. They say nothing about a command: one may have been applied just before, or may still run. */
export const READ_CODES: ReadonlyMap<string, string> = new Map([
  ["DEAD_LETTER_REPLAY_CLOSED", "این امکان روی این سرور خاموش است و صف خوانده نشد."],
  ["DEAD_LETTERS_BUSY", "صف همین حالا مشغول است و خوانده نشد. چند لحظه بعد دوباره بخوانید."],
  ["DEAD_LETTERS_TOO_MANY", "در صف بیش از ۵۰۰ پیام است و از این صفحه خوانده نمی‌شود. علت این انباشت باید بررسی شود."],
  ["DEAD_LETTER_QUEUE_ABSENT", "صف رویدادهای ناموفق روی این سرور پیدا نشد."],
  ["DEAD_LETTERS_UNAVAILABLE", "صف خوانده نشد. کمی بعد دوباره بخوانید."],
]);
/** For an answer that proves that nothing was applied; an unknown outcome has the notice of the page. */
export const deadLetterError = (code: string | null, status: number): string =>
  (code !== null && (ERRORS.get(code) ?? (REFUSALS.has(code) || code === NOT_CHECKED ? refusalText(code) : undefined))) ||
  (status === 503 ? `سرویس در دسترس نیست. ${NOTHING} کمی بعد دوباره تلاش کنید.` : `درخواست پذیرفته نشد (${status}).`);
/** After these the request and the queue stay as the page shows them. Any other refusal says that the page is behind. */
export const staysAsShown = (code: string | null): boolean =>
  code === null || !(REFUSALS.has(code) || ["DEAD_LETTER_REPLAY_CLOSED", "DEAD_LETTER_CHANGED", "DEAD_LETTER_COMMAND_NOT_FOUND", "DEAD_LETTER_COMMAND_USED", "DEAD_LETTER_COMMAND_EXPIRED", "DEAD_LETTER_NOT_APPLIED"].includes(code));

export function reasonProblem(reason: string): string | undefined {
  const { length } = reason.trim();
  return length < REASON_MIN || length > REASON_MAX ? "دلیل را در ۱۰ تا ۲۰۰۰ نویسه بنویسید." : undefined;
}
