import assert from "node:assert/strict";
import test from "node:test";
import {
  isoToJalaliText,
  calendarForLocale,
  dayNumberToIso,
  formatDateDisplay,
  formatDateInput,
  gregorianToJalali,
  isJalaliLeapYear,
  isoToDayNumber,
  jalaliToGregorian,
  monthLength,
  monthNames,
  parseDateInput,
  todayIso,
  weekdayNames,
  weekdayOf,
} from "./calendar";

const KNOWN: [string, [number, number, number]][] = [
  ["1979-02-11", [1357, 11, 22]],
  ["2019-03-21", [1398, 1, 1]],
  ["2021-03-20", [1399, 12, 30]],
  ["2021-03-21", [1400, 1, 1]],
  ["2024-03-20", [1403, 1, 1]],
  ["2025-03-20", [1403, 12, 30]],
  ["2025-03-21", [1404, 1, 1]],
  ["2026-03-21", [1405, 1, 1]],
  ["2026-12-23", [1405, 10, 2]],
];

test("known Jalali and Gregorian pairs convert both ways", () => {
  for (const [iso, [year, month, day]] of KNOWN) {
    const [gy, gm, gd] = iso.split("-").map(Number);
    assert.deepEqual(gregorianToJalali({ year: gy, month: gm, day: gd }), { year, month, day }, iso);
    assert.deepEqual(jalaliToGregorian({ year, month, day }), { year: gy, month: gm, day: gd }, iso);
  }
});

test("Jalali leap years follow the official calendar", () => {
  for (const y of [1391, 1395, 1399, 1403, 1408]) assert.equal(isJalaliLeapYear(y), true, String(y));
  for (const y of [1400, 1401, 1402, 1404, 1405, 1406, 1407]) assert.equal(isJalaliLeapYear(y), false, String(y));
  assert.equal(monthLength("jalali", 1403, 12), 30);
  assert.equal(monthLength("jalali", 1404, 12), 29);
  assert.equal(monthLength("gregorian", 2024, 2), 29);
  assert.equal(monthLength("gregorian", 1900, 2), 28);
  assert.equal(monthLength("gregorian", 2000, 2), 29);
});

test("every day from 1900 to 2100 round-trips and stays consecutive", () => {
  const start = isoToDayNumber("1900-01-01")!;
  const end = isoToDayNumber("2100-12-31")!;
  let previous = gregorianToJalali({ year: 1899, month: 12, day: 31 });
  for (let day = start; day <= end; day += 1) {
    const iso = dayNumberToIso(day);
    const [gy, gm, gd] = iso.split("-").map(Number);
    const j = gregorianToJalali({ year: gy, month: gm, day: gd });
    assert.equal(dayNumberToIso(isoToDayNumber(iso)!), iso);
    assert.deepEqual(jalaliToGregorian(j), { year: gy, month: gm, day: gd });
    const next =
      previous.day < monthLength("jalali", previous.year, previous.month)
        ? { ...previous, day: previous.day + 1 }
        : previous.month < 12
          ? { year: previous.year, month: previous.month + 1, day: 1 }
          : { year: previous.year + 1, month: 1, day: 1 };
    assert.deepEqual(j, next, iso);
    previous = j;
  }
});

test("Persian, Arabic-Indic and Latin digits parse to one canonical date", () => {
  for (const text of ["۱۴۰۵/۱۰/۰۲", "١٤٠٥/١٠/٠٢", "1405/10/02", "1405-10-2", " 1405.10.2 ", "۱۴۰۵ / ۱۰ / ۲"]) {
    assert.deepEqual(parseDateInput(text, "jalali"), { kind: "valid", iso: "2026-12-23" }, text);
  }
  assert.deepEqual(parseDateInput("2026/12/23", "gregorian"), { kind: "valid", iso: "2026-12-23" });
  assert.deepEqual(parseDateInput("", "jalali"), { kind: "empty" });
  assert.deepEqual(parseDateInput("   ", "gregorian"), { kind: "empty" });
});

test("impossible dates are rejected in each calendar", () => {
  for (const text of ["1404/12/30", "1405/13/01", "1405/07/31", "1405/00/10", "14051002", "abc", "05/10/02"]) {
    assert.deepEqual(parseDateInput(text, "jalali"), { kind: "invalid" }, text);
  }
  assert.deepEqual(parseDateInput("1403/12/30", "jalali"), { kind: "valid", iso: "2025-03-20" });
  for (const text of ["2023/02/29", "2026/04/31", "1900/02/29"]) {
    assert.deepEqual(parseDateInput(text, "gregorian"), { kind: "invalid" }, text);
  }
  assert.deepEqual(parseDateInput("2024/02/29", "gregorian"), { kind: "valid", iso: "2024-02-29" });
});

test("display and input text follow the locale without shifting the date", () => {
  assert.equal(calendarForLocale("fa"), "jalali");
  assert.equal(calendarForLocale("en"), "gregorian");
  assert.equal(formatDateInput("2026-12-23", "fa"), "۱۴۰۵/۱۰/۰۲");
  assert.equal(formatDateInput("2026-12-23", "en"), "2026/12/23");
  assert.equal(formatDateInput("not-a-date", "fa"), "");
  const fa = formatDateDisplay("2026-12-23", "fa");
  assert.match(fa, /۱۴۰۵/);
  assert.match(fa, /دی/);
  assert.match(formatDateDisplay("2026-12-23", "en"), /23 December 2026/);
  // The first and last moments of a UTC day keep the same calendar date.
  assert.match(formatDateDisplay("2025-03-20", "fa"), /۳۰ اسفند ۱۴۰۳/);
});

test("month and weekday names follow the calendar week", () => {
  assert.equal(monthNames("fa")[0], "فروردین");
  assert.equal(monthNames("fa")[9], "دی");
  assert.equal(monthNames("en")[0], "January");
  assert.equal(weekdayNames("fa").length, 7);
  assert.equal(weekdayOf(isoToDayNumber("2026-12-23")!), 3);
  assert.equal(weekdayOf(isoToDayNumber("2000-01-01")!), 6);
});

test("today uses the local calendar date", () => {
  assert.equal(todayIso(new Date(2026, 11, 23, 23, 59)), "2026-12-23");
  assert.equal(todayIso(new Date(2026, 11, 23, 0, 0)), "2026-12-23");
});

test("provider dates convert from the canonical ISO value whichever calendar collected it", () => {
  // An English user picks 9 September 1992 in the Gregorian picker; the provider receives the Jalali text.
  assert.equal(isoToJalaliText("1992-09-09"), "1371/06/18");
  // A Persian user types 1371/06/18; parsing gives the same ISO date and the same provider text.
  const typed = parseDateInput("۱۳۷۱/۰۶/۱۸", "jalali");
  assert.equal(typed.kind, "valid");
  if (typed.kind === "valid") assert.equal(isoToJalaliText(typed.iso), "1371/06/18");
  assert.equal(parseDateInput("1992/09/09", "gregorian").kind === "valid" ? isoToJalaliText("1992-09-09") : "", "1371/06/18");
  assert.equal(isoToJalaliText("not-a-date"), "");
});
