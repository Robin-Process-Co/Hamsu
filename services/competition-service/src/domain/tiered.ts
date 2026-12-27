import { Frac, parseDecimal } from "./decimal";

/**
 * Tiered fee arithmetic (Decisions D-027, D-029, D-166, D-170). Pure: no clock, no database.
 *
 * - The window is counted in complete calendar days of Asia/Tehran. Day boundaries come from
 *   the time-zone rules, never from a fixed offset, so past daylight-saving days are right too.
 * - Money is exact: every amount and rate is a `Frac` (integer numerator and denominator).
 *   No floating-point number takes part in a comparison or a fee.
 */
export const VOLUME_TIME_ZONE = "Asia/Tehran";

const DAY_MS = 86_400_000;
const dateFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: VOLUME_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
});

/** The Tehran calendar date (`YYYY-MM-DD`) that contains the instant. */
export function tehranDate(instantMs: number): string {
  const parts = dateFormat.formatToParts(new Date(instantMs));
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Calendar arithmetic on a date; no time zone is involved. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * The first instant of a Tehran calendar date, in milliseconds since the epoch.
 *
 * Found by search, not by subtracting an offset: on a day whose local midnight was skipped
 * by a clock change, the day starts at the first instant that carries its date.
 */
export function tehranDayStart(date: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || addDays(date, 0) !== date) throw new Error("Invalid calendar date");
  const [y, m, d] = date.split("-").map(Number);
  let low = Date.UTC(y, m - 1, d) - 2 * DAY_MS; // certainly before the day
  let high = Date.UTC(y, m - 1, d) + 2 * DAY_MS; // certainly inside or after it
  while (high - low > 1) {
    const mid = low + Math.floor((high - low) / 2);
    if (tehranDate(mid) >= date) high = mid;
    else low = mid;
  }
  return high;
}

export type VolumeWindow = {
  /** Tehran date of the allocation. Never part of the window. */
  date: string;
  windowDays: number;
  /** First instant of the date `date − windowDays`. Inclusive. */
  startMs: number;
  /** First instant of `date`. Exclusive. It is also the cutoff after which a recorded fact waits for the next day. */
  endMs: number;
};

/**
 * The window of an allocation created at `instantMs`: the `windowDays` complete Tehran days
 * before the allocation's day (Decision D-166).
 */
export function volumeWindow(instantMs: number, windowDays: number): VolumeWindow {
  if (!Number.isSafeInteger(instantMs)) throw new Error("Invalid instant");
  if (!Number.isInteger(windowDays) || windowDays < 1 || windowDays > 3660) throw new Error("Invalid window length");
  const date = tehranDate(instantMs);
  return { date, windowDays, startMs: tehranDayStart(addDays(date, -windowDays)), endMs: tehranDayStart(date) };
}

/**
 * Whether a ledger fact counts for a window.
 *
 * It must have qualified inside the window, and it must have been recorded before the day
 * began. A fact that is processed late therefore never changes a tier during the day; it
 * counts from the next day while it is still inside that day's window.
 */
export function countsInWindow(window: VolumeWindow, qualifiedAtMs: number, recordedAtMs: number): boolean {
  return qualifiedAtMs >= window.startMs && qualifiedAtMs < window.endMs && recordedAtMs < window.endMs;
}

export type Tier = { upTo: string | null; percent: string };
export type ParsedTier = { upTo: Frac | null; percent: Frac };

/**
 * Reads a bound schedule. Null when it is not a usable schedule: at least two tiers, bounds
 * strictly rising, rates from 0 to 100, the last tier without a bound.
 */
export function parseSchedule(value: unknown): ParsedTier[] | null {
  if (!Array.isArray(value) || value.length < 2 || value.length > 20) return null;
  const tiers: ParsedTier[] = [];
  let previous: Frac | null = null;
  for (let i = 0; i < value.length; i++) {
    const raw = value[i] as { upTo?: unknown; percent?: unknown } | null;
    if (!raw || typeof raw !== "object" || typeof raw.percent !== "string") return null;
    const percent = parseDecimal(raw.percent);
    if (!percent || percent.lt(Frac.ZERO) || percent.gt(Frac.HUNDRED)) return null;
    if (i === value.length - 1) {
      if (raw.upTo !== null && raw.upTo !== undefined) return null;
      tiers.push({ upTo: null, percent });
      continue;
    }
    if (typeof raw.upTo !== "string") return null;
    const upTo = parseDecimal(raw.upTo);
    if (!upTo || !upTo.isPositive() || (previous && !upTo.gt(previous))) return null;
    previous = upTo;
    tiers.push({ upTo, percent });
  }
  return tiers;
}

/**
 * The tier that holds a settled volume: the first whose upper bound is not below it; the last
 * tier otherwise. A volume exactly on a bound belongs to the tier that ends there (D-046).
 * Null for a negative volume, which is never a valid total.
 */
export function selectTier(volume: Frac, schedule: readonly ParsedTier[]): { index: number; percent: Frac } | null {
  if (volume.lt(Frac.ZERO) || schedule.length === 0) return null;
  for (let i = 0; i < schedule.length; i++) {
    const bound = schedule[i].upTo;
    if (bound === null || volume.lte(bound)) return { index: i, percent: schedule[i].percent };
  }
  return null;
}
