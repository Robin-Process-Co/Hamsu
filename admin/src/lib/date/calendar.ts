import { toLatinDigits } from "../validation/iran";

/**
 * Date-only calendar helpers (Docs/design-system.md §11.4).
 *
 * The canonical value is always an ISO `YYYY-MM-DD` Gregorian string. Persian
 * interfaces show and accept the Jalali calendar, English interfaces the
 * Gregorian calendar. No helper here creates a local-time `Date`, so a value
 * never shifts by a day across time zones.
 */

export type CalendarSystem = "jalali" | "gregorian";

export type DateParts = { year: number; month: number; day: number };

export type ParsedDate =
  | { kind: "empty" }
  | { kind: "valid"; iso: string }
  | { kind: "invalid" };

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Persian pages use the Jalali calendar; every other locale uses Gregorian. */
export function calendarForLocale(locale: string | undefined): CalendarSystem {
  return (locale ?? "fa").startsWith("fa") ? "jalali" : "gregorian";
}

const div = (a: number, b: number) => Math.trunc(a / b);
const mod = (a: number, b: number) => a - Math.trunc(a / b) * b;

// Jalaali break years (Borkowski); valid for Jalali years -61 to 3177.
const BREAKS = [
  -61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178,
];

function jalCal(jy: number): { leap: number; gy: number; march: number } {
  const gy = jy + 621;
  let leapJ = -14;
  let jp = BREAKS[0];
  let jump = 0;
  for (let i = 1; i < BREAKS.length; i += 1) {
    const jm = BREAKS[i];
    jump = jm - jp;
    if (jy < jm) break;
    leapJ += div(jump, 33) * 8 + div(mod(jump, 33), 4);
    jp = jm;
  }
  let n = jy - jp;
  leapJ += div(n, 33) * 8 + div(mod(n, 33) + 3, 4);
  if (mod(jump, 33) === 4 && jump - n === 4) leapJ += 1;
  const leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
  const march = 20 + leapJ - leapG;
  if (jump - n < 6) n = n - jump + div(jump + 4, 33) * 33;
  let leap = mod(mod(n + 1, 33) - 1, 4);
  if (leap === -1) leap = 4;
  return { leap, gy, march };
}

function g2d(gy: number, gm: number, gd: number): number {
  let d = div((gy + div(gm - 8, 6) + 100100) * 1461, 4) + div(153 * mod(gm + 9, 12) + 2, 5) + gd - 34840408;
  d = d - div(div(gy + 100100 + div(gm - 8, 6), 100) * 3, 4) + 752;
  return d;
}

function d2g(jdn: number): DateParts {
  let j = 4 * jdn + 139361631;
  j = j + div(div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
  const i = div(mod(j, 1461), 4) * 5 + 308;
  const day = div(mod(i, 153), 5) + 1;
  const month = mod(div(i, 153), 12) + 1;
  const year = div(j, 1461) - 100100 + div(8 - month, 6);
  return { year, month, day };
}

function j2d(jy: number, jm: number, jd: number): number {
  const r = jalCal(jy);
  return g2d(r.gy, 3, r.march) + (jm - 1) * 31 - div(jm, 7) * (jm - 7) + jd - 1;
}

function d2j(jdn: number): DateParts {
  const gy = d2g(jdn).year;
  let year = gy - 621;
  const r = jalCal(year);
  let k = jdn - g2d(gy, 3, r.march);
  if (k >= 0) {
    if (k <= 185) return { year, month: 1 + div(k, 31), day: mod(k, 31) + 1 };
    k -= 186;
  } else {
    year -= 1;
    k += 179;
    if (r.leap === 1) k += 1;
  }
  return { year, month: 7 + div(k, 30), day: mod(k, 30) + 1 };
}

const MIN_YEAR = { jalali: 1, gregorian: 622 } as const;
const MAX_YEAR = { jalali: 3177, gregorian: 3798 } as const;

export function isJalaliLeapYear(year: number): boolean {
  return jalCal(year).leap === 0;
}

export function isGregorianLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function monthLength(calendar: CalendarSystem, year: number, month: number): number {
  if (calendar === "jalali") {
    if (month <= 6) return 31;
    if (month <= 11) return 30;
    return isJalaliLeapYear(year) ? 30 : 29;
  }
  if (month === 2) return isGregorianLeapYear(year) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

export function isValidParts(calendar: CalendarSystem, p: DateParts): boolean {
  return (
    Number.isInteger(p.year) &&
    Number.isInteger(p.month) &&
    Number.isInteger(p.day) &&
    p.year >= MIN_YEAR[calendar] &&
    p.year <= MAX_YEAR[calendar] &&
    p.month >= 1 &&
    p.month <= 12 &&
    p.day >= 1 &&
    p.day <= monthLength(calendar, p.year, p.month)
  );
}

/** Day number (Julian day) of a valid date in either calendar. */
export function toDayNumber(calendar: CalendarSystem, p: DateParts): number {
  return calendar === "jalali" ? j2d(p.year, p.month, p.day) : g2d(p.year, p.month, p.day);
}

export function fromDayNumber(calendar: CalendarSystem, day: number): DateParts {
  return calendar === "jalali" ? d2j(day) : d2g(day);
}

export function jalaliToGregorian(p: DateParts): DateParts {
  return d2g(j2d(p.year, p.month, p.day));
}

export function gregorianToJalali(p: DateParts): DateParts {
  return d2j(g2d(p.year, p.month, p.day));
}

const pad = (n: number, width: number) => String(n).padStart(width, "0");

/** Jalali `yyyy/mm/dd` in Latin digits, the format identity documents and Finnotech use. */
export function isoToJalaliText(iso: string): string {
  const g = isoToParts(iso);
  if (!g) return "";
  const j = gregorianToJalali(g);
  return `${pad(j.year, 4)}/${pad(j.month, 2)}/${pad(j.day, 2)}`;
}

export function partsToIso(p: DateParts): string {
  return `${pad(p.year, 4)}-${pad(p.month, 2)}-${pad(p.day, 2)}`;
}

/** Parses a canonical ISO date; returns null for anything that is not a real Gregorian date. */
export function isoToParts(iso: string): DateParts | null {
  const m = ISO_DATE.exec(iso);
  if (!m) return null;
  const p = { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
  return isValidParts("gregorian", p) ? p : null;
}

export function isoToDayNumber(iso: string): number | null {
  const p = isoToParts(iso);
  return p ? g2d(p.year, p.month, p.day) : null;
}

export function dayNumberToIso(day: number): string {
  return partsToIso(d2g(day));
}

/** Today's date in the browser's own time zone, as a canonical ISO date. */
export function todayIso(now: Date = new Date()): string {
  return partsToIso({ year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() });
}

/**
 * Reads what a person typed: Persian, Arabic-Indic or Latin digits, year first,
 * separated by `/`, `-`, `.` or spaces, in the page's calendar.
 */
export function parseDateInput(text: string, calendar: CalendarSystem): ParsedDate {
  const latin = toLatinDigits(text).trim();
  if (!latin) return { kind: "empty" };
  const m = /^(\d{4})\s*[/\-.\s\u066B\u2215]\s*(\d{1,2})\s*[/\-.\s\u066B\u2215]\s*(\d{1,2})$/.exec(latin);
  if (!m) return { kind: "invalid" };
  const p = { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
  if (!isValidParts(calendar, p)) return { kind: "invalid" };
  const greg = calendar === "jalali" ? jalaliToGregorian(p) : p;
  return { kind: "valid", iso: partsToIso(greg) };
}

/** Digits shown in a locale: Persian digits on Persian pages, Latin elsewhere. */
export function localizeDigits(text: string, locale: string | undefined): string {
  if (!(locale ?? "fa").startsWith("fa")) return text;
  return text.replace(/\d/g, (d) => String.fromCharCode(0x06f0 + Number(d)));
}

/** The editable text for a canonical value, for example `۱۴۰۵/۱۰/۰۲` or `2026/12/23`. */
export function formatDateInput(
  iso: string,
  locale: string | undefined,
  calendar: CalendarSystem = calendarForLocale(locale),
): string {
  const g = isoToParts(iso);
  if (!g) return "";
  const p = calendar === "jalali" ? gregorianToJalali(g) : g;
  return localizeDigits(`${pad(p.year, 4)}/${pad(p.month, 2)}/${pad(p.day, 2)}`, locale);
}

function intlTag(locale: string | undefined, calendar: CalendarSystem): string {
  const fa = (locale ?? "fa").startsWith("fa");
  if (calendar === "jalali") return fa ? "fa-IR-u-ca-persian-nu-arabext" : "en-GB-u-ca-persian";
  return fa ? "fa-IR-u-ca-gregory-nu-arabext" : "en-GB-u-ca-gregory";
}

/**
 * Reading form of a date-only value, for example `۲ دی ۱۴۰۵` or `23 December 2026`.
 * Gregorian text is formatted in UTC so the calendar date never moves.
 */
export function formatDateDisplay(
  iso: string,
  locale: string | undefined,
  calendar: CalendarSystem = calendarForLocale(locale),
): string {
  const g = isoToParts(iso);
  if (!g) return "";
  if (calendar === "jalali") {
    // Our own conversion, so the text always matches the input and the grid.
    const j = gregorianToJalali(g);
    return localizeDigits(`${j.day} ${monthNames(locale, calendar)[j.month - 1]} ${j.year}`, locale);
  }
  return new Intl.DateTimeFormat(intlTag(locale, calendar), {
    timeZone: "UTC",
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(new Date(Date.UTC(g.year, g.month - 1, g.day)));
}

/** Month names of the page's calendar, January/Farvardin first. */
export function monthNames(locale: string | undefined, calendar: CalendarSystem = calendarForLocale(locale)): string[] {
  const fmt = new Intl.DateTimeFormat(intlTag(locale, calendar), { timeZone: "UTC", month: "long" });
  return Array.from({ length: 12 }, (_, i) => {
    const g = calendar === "jalali" ? jalaliToGregorian({ year: 1400, month: i + 1, day: 15 }) : { year: 2021, month: i + 1, day: 15 };
    return fmt.format(new Date(Date.UTC(g.year, g.month - 1, g.day)));
  });
}

/** First weekday of the calendar week: Saturday for Jalali, Monday for Gregorian. */
export function weekStart(calendar: CalendarSystem): number {
  return calendar === "jalali" ? 6 : 1;
}

/** Weekday (0 = Sunday) of a day number. */
export function weekdayOf(day: number): number {
  return mod(day + 1, 7);
}

/** Short weekday names in calendar-week order. */
export function weekdayNames(locale: string | undefined, calendar: CalendarSystem = calendarForLocale(locale)): string[] {
  const fmt = new Intl.DateTimeFormat(intlTag(locale, calendar), { timeZone: "UTC", weekday: "narrow" });
  const start = weekStart(calendar);
  // 2021-01-03 was a Sunday.
  return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(Date.UTC(2021, 0, 3 + ((start + i) % 7)))));
}
