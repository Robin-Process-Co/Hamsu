/**
 * What the dashboard says about the reads of other pages: the work that waits, the condition of the services and one
 * sentence above both. Free of React. Everything here comes from an answer of a service; there is no rate, trend or
 * target, because no service gives one yet and the definitions of the figures wait for the owner (D-312).
 */
import type { StatusTone } from "../components/ui/Status";
import type { AdminIconId } from "./admin-nav";
import { changeWords, type CategoryRow } from "./category-correction-view";
import type { ReviewCase } from "./confirmation-review-view";
import { OPENING_REASON_LABELS } from "./confirmation-review-view";
import type { ConfigOverview } from "./config-types";
import { KYC_KIND_LABELS, label } from "./kyc-labels";
import { KIND_LABELS, isTestKind, type LegalList } from "./legal-document-view";
import { MODE_LABELS, labelOf } from "./market-admin-labels";
import { PRIVACY_TYPE_LABELS, type PrivacyRow } from "./privacy-request-view";
import { scanAlerts, type ScanStatus } from "./scan-status";

/** `off`: the account may not open the page this comes from, so it is not asked for. `idle`: read only when asked. */
export type SourceState = "off" | "idle" | "loading" | "ready" | "restricted" | "failed";

export type Area = "identity" | "market" | "requests" | "system";
export const AREA_LABELS: Record<Area, string> = { identity: "احراز هویت", market: "بازار", requests: "درخواست کاربران", system: "تنظیمات و متن‌ها" };
export type WorkItem = {
  id: string; area: Area; title: string; kind: string; state: string; href: string;
  /** The mark of its page in the menu. */
  icon: AdminIconId;
  /** Since when it waits, where the service says so. */
  since: string | null;
  /** Its own time limit has passed. Age alone never makes work late: no such limit is decided. */
  late: boolean;
};

type Obj = Record<string, unknown>;
const obj = (value: unknown): value is Obj => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === "string" && value !== "";
const textOrNull = (value: unknown): value is string | null => value === null || typeof value === "string";
const count = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;
const time = (value: unknown): value is string => text(value) && !Number.isNaN(Date.parse(value));
/** Null when one entry cannot be read, so that half a list is never shown as the whole. */
const listOf = <T>(value: unknown, holds: (item: Obj) => boolean): T[] | null =>
  Array.isArray(value) && value.every((item) => obj(item) && holds(item)) ? (value as T[]) : null;

export type Cases = {
  items: Array<{ verificationCaseId: string; caseKind: string; applicantName: string | null; updatedAt: string; awaitingSecondApproval?: boolean }>;
  total: number;
  counts: Record<string, number>;
};
export function parseCases(body: unknown): Cases | null {
  if (!obj(body) || !count(body.total) || !obj(body.counts) || !Object.values(body.counts).every(count)) return null;
  const items = listOf<Cases["items"][number]>(body.items, (item) =>
    text(item.verificationCaseId) && text(item.caseKind) && textOrNull(item.applicantName) && time(item.updatedAt));
  return items && { items, total: body.total, counts: body.counts as Record<string, number> };
}

export type Opportunities = { items: Array<{ opportunityId: string; title: string | null; mode: string; endTime: string | null; submittedAt?: string | null }>; more: boolean };
export function parseOpportunities(body: unknown): Opportunities | null {
  if (!obj(body) || !textOrNull(body.nextCursor)) return null;
  const items = listOf<Opportunities["items"][number]>(body.items, (item) => text(item.opportunityId) && textOrNull(item.title) && text(item.mode) && textOrNull(item.endTime) && textOrNull(item.submittedAt ?? null));
  return items && { items, more: body.nextCursor !== null };
}

export type Competition = {
  opportunityId: string; title: string | null; mode: string; status: string; paused?: boolean; startTime: string; endTime: string; activeOfferCount: number;
};
export type Competitions = { items: Competition[]; more: boolean };
export function parseCompetitions(body: unknown): Competitions | null {
  if (!obj(body) || !textOrNull(body.nextCursor)) return null;
  const items = listOf<Competition>(body.items, (item) =>
    text(item.opportunityId) && textOrNull(item.title) && text(item.mode) && text(item.status) && time(item.startTime) && time(item.endTime) && count(item.activeOfferCount));
  return items && { items, more: body.nextCursor !== null };
}

export type Emails = { items: Array<{ attemptedAt: string; status: string }> };
export function parseEmails(body: unknown): Emails | null {
  const items = obj(body) ? listOf<Emails["items"][number]>(body.items, (item) => time(item.attemptedAt) && text(item.status)) : null;
  return items && { items };
}

export type OpenIncident = { incidentId: string; startedAt: string; restricted: boolean | null };
export function parseIncidents(body: unknown): OpenIncident[] | null {
  return listOf<OpenIncident>(body, (item) => text(item.incidentId) && time(item.startedAt) && (item.restricted === null || typeof item.restricted === "boolean"));
}

export type Finnotech = { configured: boolean; credentialCheck: string; enabled: number; proven: number };
export function parseFinnotech(body: unknown): Finnotech | null {
  if (!obj(body) || typeof body.configured !== "boolean" || !text(body.credentialCheck) || !obj(body.serviceStatus)) return null;
  const services = Object.values(body.serviceStatus);
  if (!services.every((s) => obj(s) && typeof s.serviceEnabled === "boolean" && text(s.operationalVerification))) return null;
  const enabled = (services as Obj[]).filter((s) => s.serviceEnabled);
  return { configured: body.configured, credentialCheck: body.credentialCheck, enabled: enabled.length, proven: enabled.filter((s) => s.operationalVerification === "yes").length };
}

export function parseConfig(body: unknown): ConfigOverview | null {
  if (!obj(body) || !Array.isArray(body.settings) || !Array.isArray(body.drafts) || !Array.isArray(body.consumers) || !obj(body.current)) return null;
  return count(body.current.versionNo) ? (body as unknown as ConfigOverview) : null;
}

export type Activity = { items: Array<{ id: string; at: string; actorId: string; action: string; status: string }>; actors: Record<string, string> };
export function parseActivity(body: unknown): Activity | null {
  if (!obj(body) || !obj(body.actors)) return null;
  const items = listOf<Activity["items"][number]>(body.items, (item) => text(item.id) && time(item.at) && text(item.actorId) && text(item.action) && text(item.status));
  return items && { items, actors: body.actors as Record<string, string> };
}

/**
 * Open cases by whom they wait for. `counts` holds the cases in review and the ones sent back for correction, `total` only
 * the ones in review. The list names the kinds of those, so a kind is split only while the list holds all of them.
 */
export type CaseSplit = { review: number; applicant: number; kinds: Array<{ kind: string; open: number; review: number | null }> };
export function splitCases({ items, total, counts }: Cases): CaseSplit {
  const kinds = Object.entries(counts).map(([kind, open]) => ({ kind, open, review: items.filter((item) => item.caseKind === kind).length }));
  const whole = items.length === total && kinds.every((entry) => entry.review <= entry.open);
  const open = kinds.reduce((sum, entry) => sum + entry.open, 0);
  return { review: total, applicant: Math.max(0, open - total), kinds: whole ? kinds : kinds.map((entry) => ({ ...entry, review: null })) };
}

// ---- Work ----

export const caseWork = ({ items }: Cases): WorkItem[] => items.map((item) => ({
  id: item.verificationCaseId, area: "identity", icon: "review", title: item.applicantName || "نام ثبت نشده", kind: label(KYC_KIND_LABELS, item.caseKind),
  state: item.awaitingSecondApproval ? "منتظر بازبین دوم" : "منتظر بررسی", href: `/identity/kyc/cases/${item.verificationCaseId}`, since: item.updatedAt, late: false,
}));

export const approvalWork = ({ items }: Opportunities): WorkItem[] => items.map((item) => ({
  id: item.opportunityId, area: "market", icon: "opportunity", title: item.title || "فرصت بدون عنوان", kind: `فرصت، ${labelOf(MODE_LABELS, item.mode)}`,
  state: "منتظر تأیید انتشار", href: `/marketplace/opportunities/${item.opportunityId}`, since: item.submittedAt ?? null, late: false,
}));

/** Published, never started and past its end: only an operator can cancel it (TD-014). */
export const pastEndWork = ({ items }: Opportunities): WorkItem[] => items.map((item) => ({
  id: `end-${item.opportunityId}`, area: "market", icon: "opportunity", title: item.title || "فرصت بدون عنوان", kind: `فرصت، ${labelOf(MODE_LABELS, item.mode)}`,
  state: "زمانش گذشته، منتظر لغو", href: `/marketplace/opportunities/${item.opportunityId}`, since: item.endTime, late: true,
}));

/** Only the cases that wait for the reviewer. An extended window waits for the two parties. */
export const confirmationWork = (cases: ReviewCase[]): WorkItem[] => cases.filter((item) => item.state === "in_review").map((item) => ({
  id: item.allocationId, area: "market", icon: "confirmation", title: labelOf(OPENING_REASON_LABELS, item.openingReason), kind: "تأیید نتیجه",
  state: item.limitPassedAt ? "سقف زمان بررسی گذشته" : "منتظر بررسی", href: `/marketplace/result-confirmations/${item.allocationId}`, since: item.openedAt, late: item.limitPassedAt !== null,
}));

const requestState = (status: string): string => (status === "in_review" ? "در حال بررسی" : "منتظر بررسی");
export const privacyWork = (rows: PrivacyRow[]): WorkItem[] => rows.filter((row) => row.status === "received" || row.status === "in_review").map((row) => ({
  id: row.id, area: "requests", icon: "privacy", title: PRIVACY_TYPE_LABELS[row.type], kind: "حریم خصوصی", state: requestState(row.status),
  href: `/identity/privacy-requests/${row.id}`, since: row.createdAt, late: false,
}));
export const categoryWork = (rows: CategoryRow[]): WorkItem[] => rows.filter((row) => row.status === "received" || row.status === "in_review").map((row) => ({
  id: row.id, area: "requests", icon: "category", title: changeWords(row), kind: "اصلاح نوع حساب", state: requestState(row.status),
  href: `/identity/category-corrections/${row.id}`, since: row.createdAt, late: false,
}));

export function draftWork({ drafts, settings }: ConfigOverview): WorkItem[] {
  const names = new Map(settings.map((setting) => [setting.key, setting.labelFa]));
  return drafts.filter((d) => d.status === "pending_approval" || (d.status === "approved" && d.approvalValid)).map((d) => ({
    id: d.draftId, area: "system", icon: "settings", title: names.get(d.settingKey) ?? "تنظیم بدون نام", kind: "تغییر تنظیمات",
    state: d.status === "approved" ? "تأییدشده، منتظر انتشار" : "منتظر تأیید", href: "/system/configuration?tab=drafts", since: d.updatedAt, late: false,
  }));
}
export const legalWork = ({ documents }: LegalList): WorkItem[] => documents.flatMap(({ kind, draft }) => (draft?.status === "submitted" ? [{
  id: draft.draftId, area: "system" as const, icon: "catalog" as const, title: KIND_LABELS[kind], kind: "متن حقوقی", state: "منتظر تصمیم",
  href: `/system/legal-documents/${kind}`, since: draft.updatedAt, late: false,
}] : []));

/** What passed its own limit first, then what waits longest. Work of unknown age follows. */
export function orderWork(items: WorkItem[]): WorkItem[] {
  const since = (item: WorkItem) => (item.since ? Date.parse(item.since) : Number.POSITIVE_INFINITY);
  return [...items].sort((a, b) => Number(b.late) - Number(a.late) || (since(a) === since(b) ? 0 : since(a) - since(b)));
}

// ---- Services ----

export type Health = { id: string; label: string; tone: Exclude<StatusTone, "plain">; state: string; detail: string | null; href: string };
const fa = (value: number) => value.toLocaleString("fa-IR", { useGrouping: false });

export function emailHealth({ items }: Emails): Health {
  const base = { id: "emails", label: "ایمیل ثبت‌نام", href: "/communications/registration-email-delivery" };
  if (items.length === 0) return { ...base, tone: "unsure", state: "بدون سابقه", detail: "هنوز ایمیلی ارسال نشده است." };
  const failed = items.filter((item) => item.status !== "smtp_accepted").length;
  const detail = failed === 0 ? `${fa(items.length)} ارسال آخر بدون خطا بوده است.` : `${fa(failed)} ارسال از ${fa(items.length)} ارسال آخر ناموفق بوده است.`;
  if (items[0].status !== "smtp_accepted") return { ...base, tone: "bad", state: "آخرین ارسال ناموفق", detail };
  return { ...base, tone: failed ? "unsure" : "good", state: failed ? "با خطای پراکنده" : "بدون خطا", detail };
}

export function scannerHealth(status: ScanStatus): Health {
  const base = { id: "scanner", label: "بررسی بدافزار", href: "/system/malware-scanner" };
  const alert = scanAlerts(status)[0];
  const waiting = status.files.pending > 0 ? `${fa(status.files.pending)} فایل در انتظار بررسی است.` : null;
  const { condition } = status.scanner;
  if (condition === "unreachable") return { ...base, tone: "bad", state: "پاسخ نمی‌دهد", detail: alert.text };
  if (condition === "outdated") return { ...base, tone: "bad", state: "فهرست قدیمی", detail: alert.text };
  if (condition === "not_configured") return { ...base, tone: "bad", state: "راه‌اندازی نشده", detail: alert.text };
  return { ...base, tone: alert ? "unsure" : "good", state: alert ? "با خطا در برخی فایل‌ها" : "آماده", detail: alert?.text ?? waiting };
}

export function finnotechHealth({ configured, credentialCheck, enabled, proven }: Finnotech): Health {
  const base = { id: "finnotech", label: "فینوتک", href: "/system/external-services/finnotech?tab=services" };
  if (!configured) return { ...base, tone: "unsure", state: "اطلاعات اتصال ناقص", detail: null };
  if (credentialCheck === "no") return { ...base, tone: "bad", state: "اطلاعات اتصال پذیرفته نشد", detail: null };
  if (enabled === 0) return { ...base, tone: "unsure", state: "سرویسی فعال نیست", detail: null };
  // Enabled is a choice; only a real successful call proves a service.
  return { ...base, tone: proven === enabled ? "good" : "unsure", state: proven === enabled ? "عملیاتی" : "بخشی بدون تأیید", detail: `${fa(proven)} سرویس از ${fa(enabled)} سرویس فعال با فراخوانی واقعی تأیید شده است.` };
}

export function configHealth({ current, consumers }: ConfigOverview): Health {
  const base = { id: "config", label: "تنظیمات عملیاتی", href: "/system/configuration" };
  if (!current.configVersionId) return { ...base, tone: "bad", state: "نسخه‌ای منتشر نشده", detail: "تا انتشار نخستین نسخه، سرویس‌ها مقدار تأییدشده‌ای ندارند." };
  const behind = consumers.filter((c) => c.appliedVersionNo === null || c.appliedVersionNo < current.versionNo).length;
  if (behind) return { ...base, tone: "unsure", state: "همگام نیست", detail: `${fa(behind)} سرویس هنوز نسخهٔ ${fa(current.versionNo)} را اعمال نکرده است.` };
  return { ...base, tone: "good", state: "همگام", detail: `نسخهٔ ${fa(current.versionNo)} منتشر شده است.` };
}

export function legalHealth({ documents }: LegalList): Health {
  const base = { id: "legal", label: "متن‌های حقوقی", href: "/system/legal-documents" };
  // Where the service lists test texts, people register with those and never with the real ones (D-362).
  const tests = documents.filter((d) => isTestKind(d.kind));
  if (tests.length > 0) {
    return tests.every((d) => d.inEffect)
      ? { ...base, tone: "good", state: "فقط ثبت‌نام آزمایشی", detail: "ثبت‌نام فقط با نشانی آزمایشی و متن‌های آزمایشی باز است." }
      : { ...base, tone: "bad", state: "ثبت‌نام بسته است", detail: "دو متن آزمایشی اکنون با هم در حال اجرا نیستند." };
  }
  const both = (["terms", "privacy"] as const).every((kind) => documents.some((d) => d.kind === kind && d.inEffect));
  const missing = documents.filter((d) => !d.current).length;
  if (!both) return { ...base, tone: "bad", state: "ثبت‌نام بسته است", detail: "شرایط استفاده و سیاست حریم خصوصی هنوز با هم اجرا نشده‌اند." };
  return { ...base, tone: missing ? "unsure" : "good", state: missing ? "ناقص" : "در حال اجرا", detail: missing ? `${fa(missing)} متن هنوز منتشر نشده است.` : null };
}

export function incidentHealth(open: OpenIncident[]): Health {
  const base = { id: "incidents", label: "رخدادهای عملیاتی", href: "/communications/incident-log" };
  if (open.length === 0) return { ...base, tone: "good", state: "رخداد بازی نیست", detail: null };
  const stopped = open.filter((item) => item.restricted === true).length;
  return { ...base, tone: "bad", state: `${fa(open.length)} رخداد باز`, detail: stopped ? `${fa(stopped)} رخداد بخشی از کار سامانه را متوقف کرده است.` : null };
}

/** What needs a person first; a service that did not answer stands before the ones that work. */
export function orderServices<T extends { health: Health | null }>(entries: T[]): T[] {
  const rank = ({ health }: T) => (health ? { bad: 0, unsure: 2, wait: 2, good: 3 }[health.tone] : 1);
  return [...entries].sort((a, b) => rank(a) - rank(b));
}

/** The services in one line, for the head of their list: what is wrong, what was not read, or that all of them are well now. */
export function servicesWords(entries: Array<{ health: Health | null; state: SourceState }>): string | null {
  if (entries.some((entry) => entry.state === "loading")) return null;
  const count = (holds: (entry: { health: Health | null; state: SourceState }) => boolean) => entries.filter(holds).length;
  const parts = [
    [count(({ health }) => health?.tone === "bad"), "مانع"],
    [count(({ health }) => health !== null && health.tone !== "bad" && health.tone !== "good"), "نیازمند توجه"],
    [count(({ health }) => health === null), "بدون پاسخ"],
    [count(({ health, state }) => health !== null && state === "failed"), "تازه خوانده نشد"],
  ].flatMap(([n, words]) => (n ? [`${fa(n as number)} ${words}`] : []));
  return parts.length ? parts.join("، ") : "همه سالم";
}

// ---- The sentence above everything ----

export type Verdict = { tone: "loading" | "bad" | "work" | "attention" | "calm" | "partial" | "unknown"; title: string; note: string | null };

/** One read: its state and what is held of it. */
export type Read = { state: SourceState; data: unknown };
/** Nothing is held of it, so nothing can be said about it. */
export const isLost = ({ state, data }: Read): boolean => data === null && (state === "failed" || state === "restricted");
/** The last read failed. What is shown, and counted, is from an earlier one. */
export const isStale = ({ state, data }: Read): boolean => data !== null && state === "failed";

/** When the oldest of what is shown was read, so that no failed read makes old figures look newer. */
export function oldestRead(reads: Array<{ data: unknown; readAt: number | null }>): number | null {
  const times = reads.flatMap(({ data, readAt }) => (data !== null && readAt !== null ? [readAt] : []));
  return times.length ? Math.min(...times) : null;
}

/** One list that work comes from. `cut`: the service holds more than it gave. */
export type WorkList = { area: Area; source: Read; cut: boolean };
/** What is known of the lists of one area, or of all of them. `whole`: every list came, and to its end. */
export type ListsState = { read: boolean; whole: boolean; cut: boolean; stale: boolean };
export function listsState(lists: WorkList[]): ListsState {
  const cut = lists.some((list) => list.cut);
  return { read: lists.some(({ source }) => source.data !== null), whole: !cut && lists.every(({ source }) => source.data !== null), cut, stale: lists.some(({ source }) => isStale(source)) };
}
/** A part of the lists alone gives no zero, and any other number only as the least. */
export const countWords = ({ read, whole }: ListsState, n: number): string => (!read || (!whole && n === 0) ? "—" : `${fa(n)}${whole ? "" : "+"}`);
/** Why an area has no rows. Only fresh and whole lists say that nothing waits. */
export function emptyWords({ read, whole, stale }: ListsState, oneArea: boolean): string {
  if (!read) return "این بخش خوانده نشد.";
  if (stale) return whole ? "در خواندن قبلی کاری منتظر نبود." : "در فهرست‌های خوانده‌شده کاری نبود؛ بخشی از آن‌ها از خواندن قبلی است و بخشی خوانده نشد.";
  if (!whole) return "در فهرست‌های خوانده‌شده کاری منتظر نیست.";
  return oneArea ? "در این بخش کاری منتظر اقدام نیست." : "کاری منتظر اقدام نیست.";
}

/**
 * Never calmer than what was read. "Nothing waits" needs a fresh answer of every list of work, and "no fault" one of
 * every part and no service that asks for attention. `lists`: the reads that work comes from. `attention`: the services
 * that are neither well nor at fault. `services`: the condition of at least one service was read.
 */
export function verdict(input: {
  all: Read[]; lists: Read[]; faults: number; attention: number; late: number; work: number; more: boolean; services: boolean;
}): Verdict {
  const asked = input.all.filter((read) => read.state !== "off");
  const lists = input.lists.filter((read) => read.state !== "off");
  if (asked.some((read) => read.state === "loading")) return { tone: "loading", title: "در حال خواندن وضعیت سامانه…", note: null };
  const lost = asked.filter(isLost).length;
  const stale = asked.filter(isStale).length;
  if (lost === asked.length) return { tone: "unknown", title: "وضعیت سامانه خوانده نشد", note: null };
  const words = (...parts: string[]) => parts.filter(Boolean).join(" ") || null;
  const gaps = words(lost ? `${fa(lost)} بخش خوانده نشد و در این جمع‌بندی نیست.` : "", stale ? `${fa(stale)} بخش تازه خوانده نشد و از خواندن قبلی است.` : "") ?? "";
  const attention = input.attention ? `${fa(input.attention)} سرویس نیازمند توجه است` : "";
  const listsLost = lists.some(isLost);
  const waiting = `${input.more ? "بیش از " : listsLost ? "دست‌کم " : ""}${fa(input.work)} کار منتظر اقدام است`;
  const besides = attention && `${attention}.`;
  const urgent = [input.faults ? `${fa(input.faults)} اختلال یا مانع` : "", input.late ? `${fa(input.late)} کار با مهلت گذشته` : ""].filter(Boolean).join(" و ");
  if (urgent) return { tone: "bad", title: `${lost ? "دست‌کم " : ""}${urgent}`, note: words(input.work ? `در مجموع ${waiting}.` : "", besides, gaps) };
  if (input.work) return { tone: "work", title: waiting, note: words(besides, gaps) ?? (input.services ? "اختلالی در سرویس‌ها دیده نشد." : null) };
  if (lists.length === 0) {
    if (gaps) return { tone: "partial", title: "وضعیت سامانه کامل خوانده نشد", note: words(besides, gaps) };
    if (attention) return { tone: "attention", title: attention, note: null };
    return { tone: "calm", title: input.services ? "اختلالی در سرویس‌ها دیده نشد" : "بخش‌های حساب شما خوانده شد", note: null };
  }
  if (listsLost || input.more) return { tone: "partial", title: "فهرست کارها کامل خوانده نشد", note: words("شاید کاری منتظر اقدام باشد.", besides, gaps) };
  if (lists.some(isStale)) return { tone: "partial", title: "فهرست کارها تازه نیست", note: words("در خواندن قبلی کاری منتظر نبود.", besides, gaps) };
  if (gaps) return { tone: "partial", title: "کاری منتظر اقدام نیست، ولی همهٔ بخش‌ها تازه خوانده نشد", note: words(besides, gaps) };
  if (attention) return { tone: "attention", title: "کاری منتظر اقدام نیست", note: besides };
  return { tone: "calm", title: "کاری منتظر اقدام نیست", note: input.services ? "اختلالی در سرویس‌ها دیده نشد." : null };
}

/** Reading is recorded as well. The reads of the panel itself are no work, and would fill the list of the latest actions. */
export const isLook = (action: string): boolean => /\.(view|list|detail|search)$/.test(action) || /^admin\.legal\.(versions|text|report|draft)$/.test(action);

/** Share of the time between start and end that has passed, 0 to 100. */
export function elapsed(startTime: string, endTime: string, now: number): number {
  const start = Date.parse(startTime);
  const end = Date.parse(endTime);
  return end <= start ? 100 : Math.round(Math.min(1, Math.max(0, (now - start) / (end - start))) * 100);
}

/** The open competitions, the next one to end first. One whose time has passed waits for a new read, so it takes no place before a live one. */
export function runningFirst(items: Competition[], now: number): Competition[] {
  const end = (item: Competition) => Date.parse(item.endTime);
  return items.filter((item) => item.status === "open").sort((a, b) => Number(end(a) <= now) - Number(end(b) <= now) || end(a) - end(b));
}

/** Whole days, hours or minutes until a time, or null when it has passed. */
export function untilWords(value: string, now: number): string | null {
  const minutes = Math.floor((Date.parse(value) - now) / 60_000);
  if (!(minutes >= 0)) return null;
  if (minutes < 60) return minutes === 0 ? "کمتر از یک دقیقه" : `${fa(minutes)} دقیقه`;
  return minutes < 48 * 60 ? `${fa(Math.floor(minutes / 60))} ساعت` : `${fa(Math.floor(minutes / 1440))} روز`;
}
