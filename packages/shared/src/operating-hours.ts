/**
 * Competition operating hours (Decisions D-236, D-262, D-263, D-274).
 *
 * A weekly schedule gives each weekday either no competition or one window. A competition runs
 * wholly inside the window of one calendar day of the platform time zone: it does not extend into
 * the following day, and it may end exactly at the closing time. The hours restrict competition
 * execution only; no deadline, reservation or other activity is read against them (D-274).
 *
 * This module holds no value: the schedule and the time zone are published configuration.
 */
export const WEEKDAYS = ["saturday", "sunday", "monday", "tuesday", "wednesday", "thursday", "friday"] as const;
export type Weekday = (typeof WEEKDAYS)[number];
/** Opening and closing time of one day as "HH:MM" of the platform time zone; null when no competition runs that day. */
export type DayHours = { open: string; close: string } | null;
export type WeeklyHours = Record<Weekday, DayHours>;

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/**
 * Reads a weekly schedule strictly: exactly the seven weekdays, each null or a window whose closing
 * time is later than its opening time on the same day. Anything else is not a schedule (null), so a
 * window that would cross midnight cannot be stated.
 */
export function parseWeeklyHours(value: unknown): WeeklyHours | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (Object.keys(input).length !== WEEKDAYS.length) return null;
  const out = {} as WeeklyHours;
  for (const day of WEEKDAYS) {
    if (!(day in input)) return null;
    const hours = input[day];
    if (hours === null) {
      out[day] = null;
      continue;
    }
    const h = hours as { open?: unknown; close?: unknown };
    if (!h || typeof h !== "object" || Object.keys(h).length !== 2) return null;
    if (typeof h.open !== "string" || typeof h.close !== "string" || !TIME_RE.test(h.open) || !TIME_RE.test(h.close)) return null;
    if (minutesOf(h.close) <= minutesOf(h.open)) return null;
    out[day] = { open: h.open, close: h.close };
  }
  return out;
}

/** Length in minutes of the longest window of the week; 0 when every day is closed. */
export function longestWindowMinutes(weekly: WeeklyHours): number {
  return Math.max(0, ...WEEKDAYS.map((day) => (weekly[day] ? minutesOf(weekly[day]!.close) - minutesOf(weekly[day]!.open) : 0)));
}

const WEEKDAY_OF: Record<string, Weekday> = { Sat: "saturday", Sun: "sunday", Mon: "monday", Tue: "tuesday", Wed: "wednesday", Thu: "thursday", Fri: "friday" };

/** Calendar day, weekday and time of day of an instant in a time zone. */
function localParts(ms: number, timeZone: string): { date: string; weekday: Weekday; msOfDay: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(ms));
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  const weekday = WEEKDAY_OF[get("weekday")];
  if (!weekday) throw new Error("The weekday of the instant could not be read");
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    weekday,
    msOfDay: (Number(get("hour")) * 3600 + Number(get("minute")) * 60 + Number(get("second"))) * 1000 + (((ms % 1000) + 1000) % 1000),
  };
}

export type ScheduleWindowProblem =
  /** Start and end lie on different calendar days of the platform time zone. */
  | { code: "SCHEDULE_SPANS_DAYS"; field: "endTime" }
  /** No competition runs on the weekday of the start. */
  | { code: "DAY_CLOSED"; field: "startTime"; weekday: Weekday }
  | { code: "STARTS_BEFORE_OPENING"; field: "startTime"; weekday: Weekday; open: string; close: string }
  | { code: "ENDS_AFTER_CLOSING"; field: "endTime"; weekday: Weekday; open: string; close: string };

/**
 * Why a competition from `startMs` to `endMs` does not fit the weekly hours, or null when it fits.
 * An end exactly at the closing time fits (D-263 item 1). The duration is not judged here.
 */
export function scheduleWindowProblem(startMs: number, endMs: number, weekly: WeeklyHours, timeZone: string): ScheduleWindowProblem | null {
  const start = localParts(startMs, timeZone);
  const end = localParts(endMs, timeZone);
  if (start.date !== end.date) return { code: "SCHEDULE_SPANS_DAYS", field: "endTime" };
  const hours = weekly[start.weekday];
  if (!hours) return { code: "DAY_CLOSED", field: "startTime", weekday: start.weekday };
  const detail = { weekday: start.weekday, open: hours.open, close: hours.close };
  if (start.msOfDay < minutesOf(hours.open) * 60_000) return { code: "STARTS_BEFORE_OPENING", field: "startTime", ...detail };
  if (end.msOfDay > minutesOf(hours.close) * 60_000) return { code: "ENDS_AFTER_CLOSING", field: "endTime", ...detail };
  return null;
}
