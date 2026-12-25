/**
 * The text of the support-policy form, both ways. Typed numbers may use Persian, Arabic-Indic
 * or Latin digits. A value that cannot be read is an error on its own field: it is never sent
 * as NaN, which JSON turns into the `null` that means "no resolution target". The service
 * validates the policy again (`support/calendar.ts`).
 */
export const PRIORITY_KEYS = ["critical", "high", "normal", "low"] as const;
export type Priority = (typeof PRIORITY_KEYS)[number];
export type Clock = "business" | "elapsed";

export type Category = { key: string; nameFa: string; nameEn: string; active: boolean };
export type SupportPolicy = {
  timezone: string; week: Record<string, [string, string][]>; holidays: string[];
  targets: Record<Priority, { firstResponseMinutes: number; resolutionMinutes: number | null; clock: Clock }>;
  categories: Category[]; escalation: { atPercent: number; groupId: string | null };
};

export type PolicyForm = {
  timezone: string; week: Record<string, string>; holidays: string;
  targets: Record<Priority, { first: string; resolution: string; clock: Clock }>;
  categories: Category[]; atPercent: string; groupId: string;
};

/** Keys: `timezone`, `week`, `week.<day>`, `holidays`, `first.<priority>`, `resolution.<priority>`, `atPercent`. */
export type PolicyErrors = Record<string, string>;

export const DAY_KEYS = ["6", "0", "1", "2", "3", "4", "5"];
const MAX_MINUTES = 525_600;
const TIME = /^(([01]\d|2[0-3]):[0-5]\d|24:00)$/;

export const toLatinDigits = (text: string): string =>
  text.replace(/[۰-۹٠-٩]/g, (d) => String(d.charCodeAt(0) - (d >= "۰" ? 0x06f0 : 0x0660)));

/** A whole number without separators or sign, or nothing. */
function wholeNumber(text: string): number | undefined {
  const plain = toLatinDigits(text).trim();
  return /^\d{1,9}$/.test(plain) ? Number(plain) : undefined;
}

const realDate = (text: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(`${text}T00:00:00Z`))
  && new Date(`${text}T00:00:00Z`).toISOString().startsWith(text);

export const toForm = (p: SupportPolicy): PolicyForm => ({
  timezone: p.timezone,
  week: Object.fromEntries(DAY_KEYS.map((d) => [d, (p.week[d] ?? []).map((i) => i.join("-")).join(", ")])),
  holidays: p.holidays.join("\n"),
  targets: Object.fromEntries(PRIORITY_KEYS.map((k) => [k, {
    first: String(p.targets[k].firstResponseMinutes),
    resolution: p.targets[k].resolutionMinutes === null ? "" : String(p.targets[k].resolutionMinutes),
    clock: p.targets[k].clock,
  }])) as PolicyForm["targets"],
  categories: p.categories, atPercent: String(p.escalation.atPercent), groupId: p.escalation.groupId ?? "",
});

export function readPolicyForm(form: PolicyForm): { policy: SupportPolicy; errors: null } | { policy: null; errors: PolicyErrors } {
  const errors: PolicyErrors = {};

  const timezone = form.timezone.trim();
  if (!timezone) errors.timezone = "منطقهٔ زمانی را وارد کنید.";

  const week: SupportPolicy["week"] = {};
  for (const [day, raw] of Object.entries(form.week)) {
    const text = toLatinDigits(raw).trim();
    if (!text) continue;
    const intervals = text.split(/[,،]/).map((i) => i.trim().split("-").map((t) => t.trim()));
    let end = "";
    const valid = intervals.every((i) => {
      const ok = i.length === 2 && TIME.test(i[0]) && TIME.test(i[1]) && i[0] >= end && i[1] > i[0];
      end = i[1];
      return ok;
    });
    if (valid) week[day] = intervals as [string, string][];
    else errors[`week.${day}`] = "بازه را مانند \u206609:00-17:00\u2069 و به‌ترتیب وارد کنید.";
  }
  if (!Object.keys(week).length && !Object.keys(errors).some((k) => k.startsWith("week."))) {
    errors.week = "دست‌کم یک روز کاری لازم است.";
  }

  const holidays = toLatinDigits(form.holidays).split(/\s+/).filter(Boolean);
  const wrong = holidays.find((d) => !realDate(d));
  if (wrong) errors.holidays = `تاریخ نادرست: \u2066${wrong}\u2069`;
  else if (holidays.length > 400) errors.holidays = "حداکثر ۴۰۰ تاریخ.";

  const targets = {} as SupportPolicy["targets"];
  for (const k of PRIORITY_KEYS) {
    const { first, resolution, clock } = form.targets[k];
    const firstMinutes = wholeNumber(first);
    const resolutionMinutes = resolution.trim() ? wholeNumber(resolution) : null;
    const inRange = (n: number | undefined) => n !== undefined && n > 0 && n <= MAX_MINUTES;
    if (!first.trim()) errors[`first.${k}`] = "این خانه الزامی است.";
    else if (!inRange(firstMinutes)) errors[`first.${k}`] = "عدد صحیح مثبت بدون جداکننده وارد کنید.";
    if (resolutionMinutes !== null) {
      if (!inRange(resolutionMinutes)) errors[`resolution.${k}`] = "عدد صحیح مثبت وارد کنید یا خانه را خالی بگذارید.";
      else if (inRange(firstMinutes) && resolutionMinutes! < firstMinutes!) errors[`resolution.${k}`] = "زمان رفع از زمان اولین پاسخ کمتر است.";
    }
    targets[k] = { firstResponseMinutes: firstMinutes!, resolutionMinutes: resolutionMinutes as number | null, clock };
  }

  const atPercent = wholeNumber(form.atPercent);
  if (atPercent === undefined || atPercent < 1 || atPercent > 100) errors.atPercent = "عددی از ۱ تا ۱۰۰ وارد کنید.";

  if (Object.keys(errors).length) return { policy: null, errors };
  return {
    errors: null,
    policy: {
      timezone, week, holidays, targets, categories: form.categories,
      escalation: { atPercent: atPercent!, groupId: form.groupId || null },
    },
  };
}

/** A new category, or the reason it cannot be added. */
export function readCategory(
  input: { key: string; nameFa: string; nameEn: string }, existing: Category[],
): { category: Category; errors: null } | { category: null; errors: PolicyErrors } {
  const key = toLatinDigits(input.key).trim();
  const nameFa = input.nameFa.trim();
  const nameEn = input.nameEn.trim();
  const errors: PolicyErrors = {};
  if (!/^[a-z][a-z0-9_]{1,39}$/.test(key)) errors.key = "حروف کوچک لاتین، رقم و _ (دست‌کم دو نویسه).";
  else if (existing.some((c) => c.key === key)) errors.key = "این شناسه وجود دارد.";
  if (!nameFa || nameFa.length > 80) errors.nameFa = "نام فارسی را وارد کنید (حداکثر ۸۰ نویسه).";
  if (!nameEn || nameEn.length > 80) errors.nameEn = "نام انگلیسی را وارد کنید (حداکثر ۸۰ نویسه).";
  if (Object.keys(errors).length) return { category: null, errors };
  return { category: { key, nameFa, nameEn, active: true }, errors: null };
}
