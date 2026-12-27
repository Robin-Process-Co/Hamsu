import assert from "node:assert/strict";
import type { DomainError } from "../../src/infra/errors";
import { formatInvoiceNumber, INVOICE_NUMBER_TIME_ZONE, KNOWN_YEAR_STARTS, solarHijriYear, type YearFormatter } from "../../src/competition/invoice-number";
import { test } from "../harness";

const unavailable = (e: DomainError) => e.code === "INVOICE_NUMBER_CALENDAR_UNAVAILABLE" && e.getStatus() === 503;

test("invoice number D-180: the Solar Hijri year changes at 00:00 Tehran on 1 Farvardin, in common and leap years", () => {
  assert.equal(INVOICE_NUMBER_TIME_ZONE, "Asia/Tehran");
  for (const [year, startUtc] of KNOWN_YEAR_STARTS) {
    const start = Date.parse(startUtc);
    assert.equal(solarHijriYear(new Date(start)), year, `first instant of ${year}`);
    assert.equal(solarHijriYear(new Date(start - 1)), year - 1, `last millisecond before ${year}`);
    assert.equal(solarHijriYear(new Date(start + 1000)), year);
    assert.equal(solarHijriYear(new Date(start - 1000)), year - 1);
  }
  // 1408 is a leap year (366 days): its last day is 30 Esfand, and 1409 starts a day later than a 365-day count gives.
  const days = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86_400_000;
  const startOf = (y: number) => KNOWN_YEAR_STARTS.find(([year]) => year === y)![1];
  assert.deepEqual([days(startOf(1407), startOf(1408)), days(startOf(1408), startOf(1409))], [365, 366]);
  assert.equal(solarHijriYear(new Date("2030-03-19T20:30:00.000Z")), 1408); // 30 Esfand 1408 in Tehran
  // The middle of a year, and the ordinary date of this project's tests.
  assert.equal(solarHijriYear(new Date("2027-01-01T11:00:00.000Z")), 1405);
  assert.equal(solarHijriYear(new Date("2026-12-25T00:00:00.000Z")), 1405);
});

test("invoice number D-180: the year is Tehran's, not UTC's or the server zone's", () => {
  // 20:29:59.999 UTC on 20 March 2026 is 23:59:59.999 in Tehran: still 1404. One millisecond later it is 1405,
  // although the UTC date has not changed and a server in another zone would still read 20 March.
  assert.equal(solarHijriYear(new Date("2026-03-20T20:29:59.999Z")), 1404);
  assert.equal(solarHijriYear(new Date("2026-03-20T20:30:00.000Z")), 1405);
  const zone = process.env.TZ;
  try {
    for (const tz of ["UTC", "America/Los_Angeles", "Asia/Tokyo"]) {
      process.env.TZ = tz;
      assert.equal(solarHijriYear(new Date("2026-03-20T20:30:00.000Z")), 1405, tz);
      assert.equal(solarHijriYear(new Date("2026-03-20T20:29:59.999Z")), 1404, tz);
    }
  } finally {
    if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
  }
});

test("invoice number D-180: six digits are a minimum width; larger numbers are written in full", () => {
  assert.equal(formatInvoiceNumber(1405, 1n), "INV-1405-000001");
  assert.equal(formatInvoiceNumber(1405, 999_999n), "INV-1405-999999");
  assert.equal(formatInvoiceNumber(1405, 1_000_000n), "INV-1405-1000000");
  assert.equal(formatInvoiceNumber(1405, 9_007_199_254_740_993n), "INV-1405-9007199254740993"); // beyond 2^53, exact
});

test("invoice number D-180: a runtime without a usable calendar is refused; no year is guessed", () => {
  const real: YearFormatter = (instant) => String(solarHijriYear(instant));
  // A formatter that silently fell back to the Gregorian calendar.
  assert.throws(() => solarHijriYear(new Date("2027-01-01T00:00:00Z"), (i) => String(i.getUTCFullYear())), unavailable);
  // A formatter that answers nothing, or not a year.
  assert.throws(() => solarHijriYear(new Date("2027-01-01T00:00:00Z"), () => ""), unavailable);
  assert.throws(() => solarHijriYear(new Date("2027-01-01T00:00:00Z"), () => "۱۴۰۵"), unavailable);
  // Calendar data that is one day off at a year boundary.
  const late: YearFormatter = (instant) => real(new Date(instant.getTime() - 86_400_000));
  assert.throws(() => solarHijriYear(new Date("2027-01-01T00:00:00Z"), late), unavailable);
  // An invalid issuance time.
  assert.throws(() => solarHijriYear(new Date(Number.NaN)), unavailable);
  // The verified runtime formatter itself is accepted when passed explicitly.
  assert.equal(solarHijriYear(new Date("2027-01-01T00:00:00Z"), real), 1405);
});
