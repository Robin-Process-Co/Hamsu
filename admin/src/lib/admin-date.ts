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
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(seconds: boolean): Intl.DateTimeFormat {
  const key = seconds ? "s" : "m";
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(ADMIN_LOCALE, {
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
  return formatterFor(Boolean(options.seconds)).format(date);
}
