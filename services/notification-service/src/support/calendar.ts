/**
 * Business-calendar arithmetic for support targets (owner decisions of 2026-12-25).
 *
 * Instants are UTC; working hours and holidays are local to the policy's IANA time zone, so a
 * daylight-saving change moves the instants and not the wall clock. A priority counts either
 * working time (the default) or elapsed time. Elapsed time is a round-the-clock promise and
 * is used only where a published policy chooses it.
 */
export const PRIORITIES = ["critical", "high", "normal", "low"] as const;
export type Priority = (typeof PRIORITIES)[number];

export type Target = {
  firstResponseMinutes: number;
  /** Null: no resolution target. There is no approved default. */
  resolutionMinutes: number | null;
  clock: "business" | "elapsed";
};

export type SupportPolicy = {
  timezone: string;
  /** Weekday (0 Sunday … 6 Saturday) to working intervals, e.g. { "6": [["09:00", "17:00"]] }. */
  week: Record<string, [string, string][]>;
  /** Local dates without working time. */
  holidays: string[];
  targets: Record<Priority, Target>;
  categories: { key: string; nameFa: string; nameEn: string; active: boolean }[];
  /** `atPercent` of a target marks a ticket as at risk; the group is who an escalation is for. */
  escalation: { atPercent: number; groupId: string | null };
};

/** Approved first-response defaults in minutes. A draft starts from them; they stay editable. */
export const DEFAULT_TARGETS: Record<Priority, Target> = {
  critical: { firstResponseMinutes: 30, resolutionMinutes: null, clock: "business" },
  high: { firstResponseMinutes: 2 * 60, resolutionMinutes: null, clock: "business" },
  normal: { firstResponseMinutes: 8 * 60, resolutionMinutes: null, clock: "business" },
  low: { firstResponseMinutes: 24 * 60, resolutionMinutes: null, clock: "business" },
};

export class PolicyError extends Error {}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new PolicyError(message);
}

const positive = (v: unknown) => Number.isInteger(v) && (v as number) > 0 && (v as number) <= 525_600;

/** The policy in its stored form; anything unexpected is refused rather than repaired. */
export function parsePolicy(input: unknown): SupportPolicy {
  check(isRecord(input), "the policy must be an object");
  const { timezone, week, holidays, targets, categories, escalation } = input;
  check(typeof timezone === "string" && /^[A-Za-z_]+\/[A-Za-z0-9_+\-/]+$|^UTC$/.test(timezone), "timezone must be an IANA name");
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
  } catch {
    throw new PolicyError("timezone is unknown");
  }

  check(isRecord(week), "week must be an object");
  const days: SupportPolicy["week"] = {};
  for (const [day, intervals] of Object.entries(week)) {
    check(/^[0-6]$/.test(day) && Array.isArray(intervals), "week keys are 0 to 6 with a list of intervals");
    let previousEnd = 0;
    for (const interval of intervals) {
      check(Array.isArray(interval) && interval.length === 2 && interval.every((t) => typeof t === "string" && TIME.test(t)),
        "an interval is [\"HH:MM\", \"HH:MM\"]");
      const [from, to] = (interval as string[]).map(minutesOf);
      check(from >= previousEnd && to > from, "intervals must be ordered, non-overlapping and end after they start");
      previousEnd = to;
    }
    if (intervals.length) days[day] = intervals as [string, string][];
  }
  check(Object.keys(days).length > 0, "at least one working day is required");

  check(Array.isArray(holidays) && holidays.length <= 400
    && holidays.every((d) => typeof d === "string" && DATE.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`))
      && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d)), "holidays must be real dates (YYYY-MM-DD)");

  check(isRecord(targets), "targets must be an object");
  const parsedTargets = {} as Record<Priority, Target>;
  for (const priority of PRIORITIES) {
    const t = targets[priority];
    check(isRecord(t) && positive(t.firstResponseMinutes), `${priority}: firstResponseMinutes must be a positive whole number`);
    check(t.resolutionMinutes === null || (positive(t.resolutionMinutes) && (t.resolutionMinutes as number) >= (t.firstResponseMinutes as number)),
      `${priority}: resolutionMinutes is null or at least the first-response target`);
    check(t.clock === "business" || t.clock === "elapsed", `${priority}: clock is business or elapsed`);
    parsedTargets[priority] = {
      firstResponseMinutes: t.firstResponseMinutes as number,
      resolutionMinutes: t.resolutionMinutes as number | null,
      clock: t.clock,
    };
  }

  check(Array.isArray(categories) && categories.length <= 50, "categories must be a list of at most 50");
  const keys = new Set<string>();
  const parsedCategories = categories.map((c) => {
    check(isRecord(c) && typeof c.key === "string" && /^[a-z][a-z0-9_]{1,39}$/.test(c.key) && !keys.has(c.key),
      "a category needs a unique key of lowercase letters, digits and _");
    keys.add(c.key);
    const name = (v: unknown) => {
      check(typeof v === "string" && v.trim().length > 0 && v.trim().length <= 80, "a category needs a Persian and an English name");
      return v.trim();
    };
    return { key: c.key, nameFa: name(c.nameFa), nameEn: name(c.nameEn), active: c.active === true };
  });

  check(isRecord(escalation) && Number.isInteger(escalation.atPercent)
    && (escalation.atPercent as number) >= 1 && (escalation.atPercent as number) <= 100, "escalation.atPercent is 1 to 100");
  check(escalation.groupId === null || (typeof escalation.groupId === "string" && UUID.test(escalation.groupId)),
    "escalation.groupId is a recipient group or null");

  return {
    timezone, week: days, holidays: [...new Set(holidays as string[])].sort(), targets: parsedTargets,
    categories: parsedCategories,
    escalation: { atPercent: escalation.atPercent as number, groupId: escalation.groupId as string | null },
  };
}

const formatters = new Map<string, Intl.DateTimeFormat>();

/** The wall clock of `instant` in the zone, expressed as if it were UTC. */
function wall(instant: number, timezone: string): number {
  let format = formatters.get(timezone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
    formatters.set(timezone, format);
  }
  const p: Record<string, number> = {};
  for (const part of format.formatToParts(instant)) if (part.type !== "literal") p[part.type] = Number(part.value);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

/**
 * The instant at which the zone shows this wall time. A time skipped by a clock change
 * resolves to the same distance after the gap; a repeated time resolves to one occurrence.
 */
function instantOf(local: number, timezone: string): number {
  const offset = (at: number) => wall(at, timezone) - Math.floor(at / 1000) * 1000;
  const first = local - offset(local);
  return local - offset(first);
}

const DAY = 86_400_000;

/** Working intervals as instants, from the local day of `from` onwards. */
function* intervals(from: number, policy: SupportPolicy): Generator<[number, number]> {
  const holidays = new Set(policy.holidays);
  const start = Math.floor(wall(from, policy.timezone) / DAY) * DAY;
  // Ten years: a bound, so a calendar made only of holidays cannot loop for ever.
  for (let day = start; day < start + 3660 * DAY; day += DAY) {
    const date = new Date(day);
    if (holidays.has(date.toISOString().slice(0, 10))) continue;
    for (const [open, close] of policy.week[String(date.getUTCDay())] ?? []) {
      yield [instantOf(day + minutesOf(open) * 60_000, policy.timezone), instantOf(day + minutesOf(close) * 60_000, policy.timezone)];
    }
  }
}

/** The instant at which `minutes` of the chosen clock have passed since `start`. */
export function dueAt(start: Date, minutes: number, clock: Target["clock"], policy: SupportPolicy): Date {
  if (clock === "elapsed") return new Date(start.getTime() + minutes * 60_000);
  let left = minutes * 60_000;
  for (const [open, close] of intervals(start.getTime(), policy)) {
    const from = Math.max(open, start.getTime());
    if (close <= from) continue;
    if (close - from >= left) return new Date(from + left);
    left -= close - from;
  }
  throw new PolicyError("the calendar has no working time for this target");
}

/** First-response and resolution instants of a ticket created at `createdAt`. */
export function targetsFor(createdAt: Date, priority: Priority, policy: SupportPolicy) {
  const t = policy.targets[priority];
  return {
    firstResponseDueAt: dueAt(createdAt, t.firstResponseMinutes, t.clock, policy),
    resolutionDueAt: t.resolutionMinutes === null ? null : dueAt(createdAt, t.resolutionMinutes, t.clock, policy),
  };
}

export type SlaState = "met" | "on_track" | "at_risk" | "breached";

/**
 * Where one target stands. `atRiskAt` is the instant the escalation share of the target was
 * used up, so the share is measured on the same clock as the target itself.
 */
export function slaState(due: Date, atRiskAt: Date, doneAt: Date | null, now: Date): SlaState {
  if (doneAt) return doneAt <= due ? "met" : "breached";
  if (now > due) return "breached";
  return now >= atRiskAt ? "at_risk" : "on_track";
}
