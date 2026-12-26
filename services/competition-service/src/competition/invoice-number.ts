import { query, type Db } from "../infra/db";
import { unavailable } from "../infra/errors";
import type { Clock } from "./store";

/**
 * Internal invoice number (Decision D-180): `INV-<Solar Hijri issuance year>-<annual number>`.
 *
 * The year is that of the issuance instant in Asia/Tehran. PostgreSQL has no Solar Hijri
 * calendar, so the year is computed here from the runtime's own calendar data; no library is
 * added. The number itself is taken from a counter row in the database, inside the transaction
 * that creates the invoice, so a rolled-back issuance takes no number and a number exists only
 * for a committed invoice. It is an internal reference, not a tax invoice number.
 */
export const INVOICE_NUMBER_TIME_ZONE = "Asia/Tehran";

/** Turns an instant into the text of its Solar Hijri year in Tehran. Replaceable in tests. */
export type YearFormatter = (instant: Date) => string;

/**
 * Known year starts (1 Farvardin, 00:00 Tehran, which is 20:30 UTC the day before; Tehran has
 * no daylight saving time). They cover common years and the leap year 1408, and are checked
 * against the runtime before it is trusted.
 */
export const KNOWN_YEAR_STARTS: ReadonlyArray<readonly [year: number, startUtc: string]> = [
  [1404, "2025-03-20T20:30:00.000Z"],
  [1405, "2026-03-20T20:30:00.000Z"],
  [1406, "2027-03-20T20:30:00.000Z"],
  [1407, "2028-03-19T20:30:00.000Z"],
  [1408, "2029-03-19T20:30:00.000Z"],
  [1409, "2030-03-20T20:30:00.000Z"],
];

function calendarUnavailable(detail: string): never {
  throw unavailable("INVOICE_NUMBER_CALENDAR_UNAVAILABLE", `The Solar Hijri calendar of this runtime cannot be used: ${detail}`);
}

function runtimeFormatter(): YearFormatter {
  const format = new Intl.DateTimeFormat("en-u-ca-persian-nu-latn", { timeZone: INVOICE_NUMBER_TIME_ZONE, year: "numeric" });
  const resolved = format.resolvedOptions();
  if (resolved.calendar !== "persian" || resolved.timeZone !== INVOICE_NUMBER_TIME_ZONE) {
    calendarUnavailable(`resolved calendar ${resolved.calendar}, time zone ${resolved.timeZone}`);
  }
  return (instant) => format.formatToParts(instant).find((part) => part.type === "year")?.value ?? "";
}

function yearWith(format: YearFormatter, instant: Date): number {
  if (Number.isNaN(instant.getTime())) calendarUnavailable("the issuance time is not a valid instant");
  const text = format(instant);
  if (!/^\d{4}$/.test(text)) calendarUnavailable(`unexpected year "${text}"`);
  return Number(text);
}

/** Refuses a runtime whose calendar or time zone data gives a wrong year at a known boundary. */
function verified(format: YearFormatter): YearFormatter {
  for (const [year, startUtc] of KNOWN_YEAR_STARTS) {
    const start = Date.parse(startUtc);
    if (yearWith(format, new Date(start)) !== year || yearWith(format, new Date(start - 1)) !== year - 1) {
      calendarUnavailable(`wrong year at the start of ${year}`);
    }
  }
  return format;
}

let trusted: YearFormatter | null = null;

/**
 * Solar Hijri year of an instant in Asia/Tehran. Throws `INVOICE_NUMBER_CALENDAR_UNAVAILABLE`
 * (503) when the runtime cannot give a verified answer; a year is never guessed.
 */
export function solarHijriYear(instant: Date, format?: YearFormatter): number {
  if (format) return yearWith(verified(format), instant);
  trusted ??= verified(runtimeFormatter());
  return yearWith(trusted, instant);
}

/** The text of a number, as the database generates it. Six digits are a minimum, not a limit. */
export function formatInvoiceNumber(year: number, seq: bigint): string {
  const digits = seq.toString();
  return `INV-${year}-${digits.length < 6 ? digits.padStart(6, "0") : digits}`;
}

export type InvoiceNumber = { year: number; seq: bigint; text: string };

/**
 * Takes the next number of the issuance year. Must run in the transaction that inserts the
 * invoice: the row lock makes concurrent issuers, in any number of service instances, wait for
 * each other, and a rollback returns the number with everything else.
 *
 * The year comes from the same clock reading that becomes `issued_at`, never from a client,
 * a payment date or the time an earlier step of the transaction ran.
 */
export async function takeInvoiceNumber(db: Db, clock: Clock, format?: YearFormatter): Promise<InvoiceNumber> {
  const year = solarHijriYear(new Date(clock.iso), format);
  const rows = await query<{ last_value: string }>(
    `INSERT INTO invoice_number_counter (solar_year, last_value) VALUES ($1, 1)
     ON CONFLICT (solar_year) DO UPDATE SET last_value = invoice_number_counter.last_value + 1
     RETURNING last_value::text`,
    [year],
    db,
  );
  const seq = BigInt(rows[0].last_value);
  return { year, seq, text: formatInvoiceNumber(year, seq) };
}
