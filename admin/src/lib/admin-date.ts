/**
 * Admin date and time display (TASK 13 calendar policy, Docs/admin-design-system.md §1.8).
 *
 * Every Admin timestamp is shown in the Jalali calendar with Persian digits in Asia/Tehran
 * time. Only the display changes: stored and transmitted values stay canonical ISO strings.
 * Missing or unparsable values render as an em dash instead of raw text.
 */
const ADMIN_LOCALE = "fa-IR-u-ca-persian-nu-arabext";
const ADMIN_TIME_ZONE = "Asia/Tehran";

/** Options for {@link formatAdminDateTime}. */
export interface AdminDateTimeOptions {
  /** Include seconds, for delivery and audit records where order within a minute matters. */
  seconds?: boolean;
  /** English screen: Gregorian calendar and Latin digits (design-system.md §7.5). Tehran time either way. */
  english?: boolean;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(seconds: boolean, english = false): Intl.DateTimeFormat {
  const key = `${seconds ? "s" : "m"}${english ? "e" : ""}`;
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(english ? "en-GB" : ADMIN_LOCALE, {
      year: "numeric",
      month: "long",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      ...(seconds ? { second: "2-digit" as const } : {}),
      hourCycle: "h23",
      timeZone: ADMIN_TIME_ZONE,
    });
    formatters.set(key, formatter);
  }
  return formatter;
}

/** Formats an ISO timestamp for Admin screens: Jalali date, Persian digits, Tehran time. */
export function formatAdminDateTime(value: string | null | undefined, options: AdminDateTimeOptions = {}): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return formatterFor(Boolean(options.seconds), Boolean(options.english)).format(date);
}

const dateOnlyFormatter = new Intl.DateTimeFormat(ADMIN_LOCALE, { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });

/**
 * Formats a stored date-only value (`yyyy-mm-dd`, e.g. a company registration date) as a Jalali
 * date. The value is read as a calendar date in UTC, so no time-zone offset can move it to the
 * previous or next day, and no time is shown.
 */
export function formatAdminDate(value: string | null | undefined): string {
  if (!value) return "—";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return "—";
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(date.getTime()) || date.getUTCDate() !== Number(match[3])) return "—";
  return dateOnlyFormatter.format(date);
}

const sinceFormatter = new Intl.RelativeTimeFormat("fa-IR-u-nu-arabext", { numeric: "always" });

/** How long ago an ISO timestamp was, in whole minutes, hours or days. Show the exact time with it. */
export function formatSince(value: string | null | undefined, now: number = Date.now()): string {
  const time = value ? Date.parse(value) : NaN;
  if (Number.isNaN(time)) return "—";
  const minutes = Math.max(0, Math.floor((now - time) / 60_000));
  if (minutes < 60) return sinceFormatter.format(-minutes, "minute");
  if (minutes < 48 * 60) return sinceFormatter.format(-Math.floor(minutes / 60), "hour");
  return sinceFormatter.format(-Math.floor(minutes / 1440), "day");
}
