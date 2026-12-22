/**
 * Server-time helpers. The competition window is decided by the server alone; the browser
 * clock is used only to advance a countdown between server readings (competition-rules.md §4.5).
 */

/** Milliseconds to add to `Date.now()` to estimate the server clock. */
export function serverOffsetMs(serverTimeIso: string, receivedAtMs: number): number {
  return Date.parse(serverTimeIso) - receivedAtMs;
}

export type Remaining = { totalMs: number; days: number; hours: number; minutes: number; seconds: number };

export function remaining(targetIso: string, serverNowMs: number): Remaining {
  const totalMs = Math.max(0, Date.parse(targetIso) - serverNowMs);
  const totalSeconds = Math.floor(totalMs / 1000);
  return {
    totalMs,
    days: Math.floor(totalSeconds / 86400),
    hours: Math.floor((totalSeconds % 86400) / 3600),
    minutes: Math.floor((totalSeconds % 3600) / 60),
    seconds: totalSeconds % 60,
  };
}

const PLATFORM_TIME_ZONE = "Asia/Tehran";

/** Absolute instant in platform time: Persian calendar and digits for `fa`, Gregorian for `en`. */
export function formatInstant(iso: string | null | undefined, locale: string): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(locale === "fa" ? "fa-IR-u-ca-persian" : "en-GB", {
    timeZone: PLATFORM_TIME_ZONE,
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

/** Value for `<input type="datetime-local">` in platform time. */
export function toPlatformInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: PLATFORM_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour") === "24" ? "00" : get("hour")}:${get("minute")}`;
}

/**
 * Reads a `datetime-local` value as platform time (Asia/Tehran, UTC+03:30, no daylight
 * saving since 2022) and returns the UTC instant.
 */
export function fromPlatformInput(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const [, y, mo, d, h, mi] = match.map(Number) as unknown as number[];
  const utc = Date.UTC(y, mo - 1, d, h, mi) - (3 * 60 + 30) * 60_000;
  return Number.isNaN(utc) ? null : new Date(utc).toISOString();
}
