/**
 * Calendar helpers for date entry. Persian pages show and select Jalali dates, English pages
 * Gregorian ones; what is stored and sent is always the same UTC instant.
 *
 * Platform time is Asia/Tehran, a fixed UTC+03:30 since daylight saving ended in 2022.
 */

export type CalendarKind = "jalali" | "gregorian";
export type DateParts = { year: number; month: number; day: number; hour: number; minute: number };

const PLATFORM_OFFSET_MS = (3 * 60 + 30) * 60_000;
const GREGORIAN_DAYS_BEFORE_MONTH = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
const div = (a: number, b: number) => Math.floor(a / b);

/** Gregorian date to Jalali date (arithmetic conversion, valid for the years the platform uses). */
export function toJalali(gy: number, gm: number, gd: number): [number, number, number] {
  let jy = gy <= 1600 ? 0 : 979;
  const y = gy - (gy <= 1600 ? 621 : 1600);
  const y2 = gm > 2 ? y + 1 : y;
  let days = 365 * y + div(y2 + 3, 4) - div(y2 + 99, 100) + div(y2 + 399, 400) - 80 + gd + GREGORIAN_DAYS_BEFORE_MONTH[gm - 1];
  jy += 33 * div(days, 12053);
  days %= 12053;
  jy += 4 * div(days, 1461);
  days %= 1461;
  if (days > 365) {
    jy += div(days - 1, 365);
    days = (days - 1) % 365;
  }
  return days < 186 ? [jy, 1 + div(days, 31), 1 + (days % 31)] : [jy, 7 + div(days - 186, 30), 1 + ((days - 186) % 30)];
}

/** Jalali date to Gregorian date. */
export function toGregorian(jy: number, jm: number, jd: number): [number, number, number] {
  let gy = jy <= 979 ? 621 : 1600;
  const y = jy - (jy <= 979 ? 0 : 979);
  let days = 365 * y + div(y, 33) * 8 + div((y % 33) + 3, 4) + 78 + jd + (jm < 7 ? (jm - 1) * 31 : (jm - 7) * 30 + 186);
  gy += 400 * div(days, 146097);
  days %= 146097;
  if (days > 36524) {
    days -= 1;
    gy += 100 * div(days, 36524);
    days %= 36524;
    if (days >= 365) days += 1;
  }
  gy += 4 * div(days, 1461);
  days %= 1461;
  if (days > 365) {
    gy += div(days - 1, 365);
    days = (days - 1) % 365;
  }
  let gd = days + 1;
  const leap = (gy % 4 === 0 && gy % 100 !== 0) || gy % 400 === 0;
  const lengths = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  let gm = 0;
  while (gm < 12 && gd > lengths[gm]) {
    gd -= lengths[gm];
    gm += 1;
  }
  return [gy, gm + 1, gd];
}

export function daysInMonth(kind: CalendarKind, year: number, month: number): number {
  if (kind === "gregorian") return new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (month <= 6) return 31;
  if (month <= 11) return 30;
  // Esfand has 30 days in a leap year: the 30th then converts back to itself.
  const [gy, gm, gd] = toGregorian(year, 12, 30);
  const back = toJalali(gy, gm, gd);
  return back[0] === year && back[1] === 12 && back[2] === 30 ? 30 : 29;
}

/** The platform-time calendar fields of a UTC instant, or null when it is not a valid instant. */
export function instantToParts(iso: string | null | undefined, kind: CalendarKind): DateParts | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  const local = new Date(ms + PLATFORM_OFFSET_MS);
  const g: [number, number, number] = [local.getUTCFullYear(), local.getUTCMonth() + 1, local.getUTCDate()];
  const [year, month, day] = kind === "jalali" ? toJalali(...g) : g;
  return { year, month, day, hour: local.getUTCHours(), minute: local.getUTCMinutes() };
}

/** The UTC instant of platform-time calendar fields, or null when they do not name a real date. */
export function partsToInstant(parts: DateParts, kind: CalendarKind): string | null {
  const { year, month, day, hour, minute } = parts;
  if (![year, month, day, hour, minute].every(Number.isInteger)) return null;
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(kind, year, month)) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  const [gy, gm, gd] = kind === "jalali" ? toGregorian(year, month, day) : [year, month, day];
  return new Date(Date.UTC(gy, gm - 1, gd, hour, minute) - PLATFORM_OFFSET_MS).toISOString();
}

export function calendarFor(locale: string): CalendarKind {
  return locale === "fa" ? "jalali" : "gregorian";
}
