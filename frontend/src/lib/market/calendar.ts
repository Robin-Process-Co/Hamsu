/**
 * Platform-time instants for competition windows. The calendar itself (Jalali on Persian
 * pages, Gregorian on English ones) belongs to the shared date field and `lib/date/calendar`;
 * this file only joins a calendar day and a time of day into the UTC instant that is stored.
 *
 * Platform time is Asia/Tehran, a fixed UTC+03:30 since daylight saving ended in 2022.
 */
import { isoToParts, monthLength, partsToIso } from "../date/calendar";

const PLATFORM_OFFSET_MS = (3 * 60 + 30) * 60_000;

/** A platform-time day (`YYYY-MM-DD`, Gregorian) and time of day. */
export type PlatformParts = { day: string; hour: number; minute: number };

/** The platform-time day and time of a UTC instant, or null when it is not a valid instant. */
export function instantToParts(iso: string | null | undefined): PlatformParts | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  const local = new Date(ms + PLATFORM_OFFSET_MS);
  return {
    day: partsToIso({ year: local.getUTCFullYear(), month: local.getUTCMonth() + 1, day: local.getUTCDate() }),
    hour: local.getUTCHours(),
    minute: local.getUTCMinutes(),
  };
}

/** The UTC instant of a platform-time day and time, or null when they do not name a real moment. */
export function partsToInstant(parts: PlatformParts): string | null {
  const date = isoToParts(parts.day);
  if (!date || date.month < 1 || date.month > 12 || date.day < 1 || date.day > monthLength("gregorian", date.year, date.month)) return null;
  const { hour, minute } = parts;
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return new Date(Date.UTC(date.year, date.month - 1, date.day, hour, minute) - PLATFORM_OFFSET_MS).toISOString();
}
