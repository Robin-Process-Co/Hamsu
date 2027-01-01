import { getPool, query, type Db } from "../infra/db";
import { badRequest, conflict } from "../infra/errors";
import { dbClock, type ClockFn } from "./store";

/**
 * Report reads of this service (Decision D-357; figures: `Docs/proposals/kpi-definitions.md`,
 * contract: `Docs/proposals/report-reads.md`).
 *
 * Read only. A figure is an aggregate and a record is listed without any party, alias or offer
 * price. Nothing here changes a record or opens a financial switch; while the switches are closed
 * the financial figures are zero or come from synthetic data.
 *
 * A period is a range of calendar days in Asia/Tehran, both included. A figure "as read" is the
 * present state of the records and is not rebuilt for a past moment.
 */
export const REPORT_TIME_ZONE = "Asia/Tehran";
/** Proposed longest range of one report, in days. To be confirmed with the definitions. */
export const REPORT_MAX_DAYS = 366;
/** Rows of one screen page, and of one export file (the approved limit of the financial export). */
export const REPORT_PAGE_ROWS = 200;
export const REPORT_EXPORT_ROWS = 10_000;

export type ReportRange = { from: string; to: string };
type Input = Record<string, unknown>;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
function day(value: unknown, name: string): string {
  if (typeof value !== "string" || !DAY.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`)) ||
      new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) {
    throw badRequest("REPORT_RANGE_REQUIRED", `"${name}" must be a calendar day written as YYYY-MM-DD`);
  }
  return value;
}

/** Both days are required. The range runs forward and is at most `REPORT_MAX_DAYS` long. */
export function reportRange(input: Input): ReportRange {
  const from = day(input.from, "from");
  const to = day(input.to, "to");
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1;
  if (days < 1 || days > REPORT_MAX_DAYS) {
    throw badRequest("REPORT_RANGE_INVALID", `The range must run forward and cover at most ${REPORT_MAX_DAYS} days`, { maxDays: REPORT_MAX_DAYS });
  }
  return { from, to };
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], name: string): T | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw badRequest("REPORT_FILTER_INVALID", `"${name}" is not a known value`, { allowed: [...allowed] });
  }
  return value as T;
}

/** `col` inside the range: from the start of the first day to the end of the last, in Tehran. `$1`, `$2` are the days. */
const within = (col: string) =>
  `(${col} >= ($1::date)::timestamp AT TIME ZONE '${REPORT_TIME_ZONE}' AND ${col} < ($2::date + 1)::timestamp AT TIME ZONE '${REPORT_TIME_ZONE}')`;
const tehranDay = (col: string) => `to_char(${col} AT TIME ZONE '${REPORT_TIME_ZONE}', 'YYYY-MM-DD')`;
const iso = (value: Date | null) => (value ? value.toISOString() : null);

async function head(range: ReportRange, clockFn: ClockFn, db: Db) {
  return { definition: "draft", smallGroups: { threshold: REPORT_SMALL_GROUP, status: "proposal" }, from: range.from, to: range.to, timeZone: REPORT_TIME_ZONE, computedAt: (await clockFn(db)).iso };
}

/** Rows asked for: a page for the screen, or a whole file for an export. An export larger than a file is refused whole. */
function paging(input: Input, forExport: boolean): { limit: number; offset: number } {
  if (forExport) return { limit: REPORT_EXPORT_ROWS + 1, offset: 0 };
  const number = (value: unknown, fallback: number, max: number, name: string) => {
    if (value === undefined || value === "") return fallback;
    const n = Number(value);
    if (!Number.isInteger(n) || n < 0 || n > max) throw badRequest("REPORT_FILTER_INVALID", `"${name}" is not valid`);
    return n;
  };
  const limit = number(input.limit, REPORT_PAGE_ROWS, REPORT_PAGE_ROWS, "limit");
  if (limit < 1) throw badRequest("REPORT_FILTER_INVALID", '"limit" is not valid');
  return { limit, offset: number(input.offset, 0, 1_000_000, "offset") };
}

function page<T>(rows: T[], forExport: boolean, limit: number, offset: number) {
  if (forExport) {
    if (rows.length > REPORT_EXPORT_ROWS) {
      throw conflict("REPORT_EXPORT_TOO_LARGE", `An export holds at most ${REPORT_EXPORT_ROWS} rows; narrow the range or the filters`, { maxRows: REPORT_EXPORT_ROWS });
    }
    return { rows, complete: true };
  }
  return { rows, limit, offset };
}

/**
 * KPI rule 6, a proposal to be confirmed with the definitions: a group made of one to four parties
 * shows no number, also under a filter, so that a breakdown never singles a party out. The text
 * "<5" stands in place of each of its numbers (a time becomes null). An empty group is zero. The
 * form is the one the report reads of `notification-service` use.
 */
export const REPORT_SMALL_GROUP = 5;
export const SMALL = "<5";
type Figure<T> = { [K in keyof T]: T[K] | typeof SMALL | null };
const DECIMAL = /^-?\d+(\.\d+)?$/;
const concealed = (value: unknown) => (typeof value === "number" || (typeof value === "string" && DECIMAL.test(value)) ? SMALL : null);
function figure<T extends { count: number }>(parties: string | number, values: T): Figure<T> {
  const n = Number(parties);
  if (!(n > 0 && n < REPORT_SMALL_GROUP)) return values as Figure<T>;
  const out = {} as Record<string, unknown>;
  for (const [key, value] of Object.entries(values)) out[key] = key === "count" ? SMALL : concealed(value);
  return out as Figure<T>;
}

/**
 * No total is answered, but a reader may know one from another breakdown. So a hidden group never
 * stands alone: when exactly one group of a breakdown is hidden, the shown group with the fewest
 * parties is hidden as well, and the single number cannot be worked out by subtraction. `part`
 * splits a list into the breakdowns it holds (the days of one measure, for instance).
 */
function breakdown<T extends { count: unknown }>(items: T[], parties: Array<string | number>, numbers: string[], part: (item: T) => string = () => ""): T[] {
  const parts = new Map<string, number[]>();
  items.forEach((item, i) => parts.set(part(item), [...(parts.get(part(item)) ?? []), i]));
  for (const indexes of parts.values()) {
    if (indexes.length < 2 || indexes.filter((i) => items[i].count === SMALL).length !== 1) continue;
    const next = indexes.filter((i) => items[i].count !== SMALL).sort((a, b) => Number(parties[a]) - Number(parties[b]) || a - b)[0];
    const target = items[next] as Record<string, unknown>;
    for (const key of numbers) target[key] = key === "count" ? SMALL : concealed(target[key]);
  }
  return items;
}

}

// ------------------------------------------------------------------------------- market

const ALLOCATION_STATUS = ["provisional", "finalized", "released", "superseded"] as const;
const MODES = ["auction", "tender"] as const;

/**
 * Allocations, reserves, established transactions and review cases (figures S-05 to S-07, S-10,
 * T-01, T-02, T-05). Quantities are summed over the allocations of the range without a unit: the
 * unit of an opportunity is not stored in this service, so a reader composes units elsewhere.
 */
export async function allocationReport(input: Input, clockFn: ClockFn = dbClock) {
  const db = getPool();
  const range = reportRange(input);
  const mode = oneOf(input.mode, MODES, "mode");
  const args = [range.from, range.to, mode];
  const MODE = "($3::text IS NULL OR c.competition_mode = $3)";
  const FROM = "FROM allocation a JOIN competition_opportunity c ON c.opportunity_id = a.opportunity_id";

  const PARTIES = "count(DISTINCT a.participant_party_id)::text AS parties";
  const created = await query<{ status: string; reserve: boolean; n: string; quantity: string; parties: string }>(
    `SELECT a.status, a.is_reserve_invitation AS reserve, count(*)::text AS n, sum(a.accepted_quantity)::text AS quantity, ${PARTIES}
       ${FROM} WHERE ${within("a.created_at")} AND ${MODE} GROUP BY 1, 2 ORDER BY 1, 2`, args, db);
  const released = await query<{ reason: string | null; n: string; quantity: string; parties: string }>(
    `SELECT a.release_reason AS reason, count(*)::text AS n, sum(a.accepted_quantity)::text AS quantity, ${PARTIES}
       ${FROM} WHERE a.status = 'released' AND ${within("a.released_at")} AND ${MODE} GROUP BY 1 ORDER BY 1`, args, db);
  const established = await query<{ currency: string; n: string; quantity: string; value: string; parties: string }>(
    `SELECT c.transaction_currency AS currency, count(*)::text AS n, sum(a.accepted_quantity)::text AS quantity,
            sum(a.accepted_quantity * a.unit_price)::text AS value, ${PARTIES}
       ${FROM} WHERE a.established_at IS NOT NULL AND ${within("a.established_at")} AND ${MODE} GROUP BY 1 ORDER BY 1`, args, db);
  const reviews = await query<{ reason: string; state: string; n: string; parties: string }>(
    `SELECT r.opening_reason AS reason,
            CASE WHEN a.status = 'finalized' THEN 'established' WHEN a.status <> 'provisional' THEN 'released'
                 WHEN a.confirmation_suspended_at IS NOT NULL THEN 'in_review' ELSE 'extended' END AS state,
            count(*)::text AS n, ${PARTIES}
       FROM confirmation_review r JOIN allocation a ON a.allocation_id = r.allocation_id
       JOIN competition_opportunity c ON c.opportunity_id = a.opportunity_id
      WHERE ${within("r.opened_at")} AND ${MODE} GROUP BY 1, 2 ORDER BY 1, 2`, args, db);
  const days = await query<{ day: string; measure: string; n: string; parties: string }>(
    `SELECT day, measure, count(*)::text AS n, count(DISTINCT party)::text AS parties FROM (
       SELECT ${tehranDay("a.created_at")} AS day, 'selected' AS measure, a.participant_party_id AS party ${FROM} WHERE ${within("a.created_at")} AND ${MODE}
       UNION ALL SELECT ${tehranDay("a.established_at")}, 'established', a.participant_party_id ${FROM} WHERE a.established_at IS NOT NULL AND ${within("a.established_at")} AND ${MODE}
       UNION ALL SELECT ${tehranDay("a.released_at")}, 'released', a.participant_party_id ${FROM} WHERE a.status = 'released' AND ${within("a.released_at")} AND ${MODE}
     ) x GROUP BY day, measure ORDER BY day, measure`, args, db);

  return {
    ...(await head(range, clockFn, db)),
    filters: { mode },
    /** Allocations selected in the range, by their status as read. */
    selected: breakdown(created.map((r) => ({ status: r.status, reserveInvitation: r.reserve, ...figure(r.parties, { count: Number(r.n), quantity: r.quantity }) })), created.map((r) => r.parties), ["count", "quantity"]),
    /** Allocations released in the range. `organizer_not_confirmed` is quantity left unallocated (D-353). */
    released: breakdown(released.map((r) => ({ reason: r.reason, ...figure(r.parties, { count: Number(r.n), quantity: r.quantity }) })), released.map((r) => r.parties), ["count", "quantity"]),
    /** Transactions established in the range; value is price times quantity, one line per currency. */
    established: breakdown(established.map((r) => ({ currency: r.currency, ...figure(r.parties, { count: Number(r.n), quantity: r.quantity, value: r.value }) })), established.map((r) => r.parties), ["count", "quantity", "value"]),
    /** Review cases opened in the range, by their state as read. */
    reviewCases: breakdown(reviews.map((r) => ({ openingReason: r.reason, state: r.state, ...figure(r.parties, { count: Number(r.n) }) })), reviews.map((r) => r.parties), ["count"]),
    /** Per day and measure (`selected`, `established`, `released`). */
    days: breakdown(days.map((r) => ({ day: r.day, measure: r.measure, ...figure(r.parties, { count: Number(r.n) }) })), days.map((r) => r.parties), ["count"], (x) => String((x as { measure?: string; toState?: string }).measure ?? (x as { toState?: string }).toState)),
  };
}

/** The allocations selected in the range. No party, alias, offer or price is part of a row. */
export async function allocationRecords(input: Input, forExport: boolean, clockFn: ClockFn = dbClock) {
  const db = getPool();
  const range = reportRange(input);
  const mode = oneOf(input.mode, MODES, "mode");
  const status = oneOf(input.status, ALLOCATION_STATUS, "status");
  const reserve = oneOf(input.reserve, ["true", "false"] as const, "reserve");
  const { limit, offset } = paging(input, forExport);
  const rows = await query<{
    allocation_id: string; opportunity_id: string; competition_mode: string; status: string; is_reserve_invitation: boolean; quantity: string;
    created_at: Date; established_at: Date | null; released_at: Date | null; release_reason: string | null;
  }>(
    `SELECT a.allocation_id, a.opportunity_id, c.competition_mode, a.status, a.is_reserve_invitation, a.accepted_quantity::text AS quantity,
            a.created_at, a.established_at, a.released_at, a.release_reason
       FROM allocation a JOIN competition_opportunity c ON c.opportunity_id = a.opportunity_id
      WHERE ${within("a.created_at")} AND ($3::text IS NULL OR c.competition_mode = $3) AND ($4::text IS NULL OR a.status = $4)
        AND ($5::boolean IS NULL OR a.is_reserve_invitation = $5)
      ORDER BY a.created_at, a.allocation_id LIMIT $6 OFFSET $7`,
    [range.from, range.to, mode, status, reserve === null ? null : reserve === "true", limit, offset], db);
  return {
    ...(await head(range, clockFn, db)),
    filters: { mode, status, reserve: reserve === null ? null : reserve === "true" },
    ...page(rows.map((r) => ({
      allocationId: r.allocation_id, opportunityId: r.opportunity_id, mode: r.competition_mode, status: r.status,
      reserveInvitation: r.is_reserve_invitation, quantity: r.quantity, selectedAt: r.created_at.toISOString(),
      establishedAt: iso(r.established_at), releasedAt: iso(r.released_at), releaseReason: r.status === "released" ? r.release_reason : null,
    })), forExport, limit, offset),
  };
}

// ------------------------------------------------------------------------------ finance

const SIDES = ["organizer", "winning_participant"] as const;
// `partially_paid` is a stored historical value only; it is not offered as a filter (partial payments are closed).
const INVOICE_STATUS = ["issued", "debt_posted", "settled", "voided"] as const;
const DEBT_STATE = ["outstanding", "overdue", "settled", "cancelled"] as const;
const UNWITHDRAWN = "NOT EXISTS (SELECT 1 FROM volume_correction v WHERE v.payment_confirmation_id = s.payment_confirmation_id)";
const DEBT_STATE_SQL = `CASE WHEN d.closed_as IS NOT NULL THEN d.closed_as
  WHEN d.due_at IS NOT NULL AND NOT d.restriction_paused AND d.due_at <= clock_timestamp() THEN 'overdue' ELSE 'outstanding' END`;

/**
 * Fees, invoices, payment confirmations and debts (figures F-01, F-02, F-04, IV-01 to IV-04,
 * IV-06, DB-01, DB-02, DB-05). Amounts are IRR, as exact decimal text. A debt carries no amount of
 * its own: its amount is that of the invoice of the same allocation and side, when one exists.
 */
export async function financeReport(input: Input, clockFn: ClockFn = dbClock) {
  const db = getPool();
  const range = reportRange(input);
  const side = oneOf(input.liableSide, SIDES, "liableSide");
  const args = [range.from, range.to, side];
  const SIDE = (alias: string) => `($3::text IS NULL OR ${alias}.liable_side = $3)`;

  const LIABLE = "count(DISTINCT i.liable_party_id)::text AS parties";
  const issued = await query<{ liable_side: string; tariff_model: string; status: string; n: string; amount: string; parties: string }>(
    `SELECT i.liable_side, i.tariff_model, i.status, count(*)::text AS n, sum(i.fee_amount_irr)::text AS amount, ${LIABLE}
       FROM invoice i WHERE ${within("i.issued_at")} AND ${SIDE("i")} GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`, args, db);
  const [open] = await query<{ n: string; amount: string | null; oldest: Date | null; parties: string }>(
    `SELECT count(*)::text AS n, sum(i.fee_amount_irr)::text AS amount, min(i.issued_at) AS oldest, ${LIABLE}
       FROM invoice i WHERE i.status NOT IN ('settled', 'voided') AND i.issued_at < ($2::date + 1)::timestamp AT TIME ZONE '${REPORT_TIME_ZONE}' AND ${SIDE("i")}
        AND $1::date IS NOT NULL`, args, db);
  const [confirmed] = await query<{ n: string; amount: string | null; parties: string }>(
    `SELECT count(*)::text AS n, sum(i.fee_amount_irr)::text AS amount, ${LIABLE}
       FROM invoice_settlement s JOIN invoice i ON i.invoice_id = s.invoice_id
      WHERE ${within("s.confirmed_at")} AND ${UNWITHDRAWN} AND ${SIDE("i")}`, args, db);
  const [withdrawn] = await query<{ n: string; amount: string | null; parties: string }>(
    `SELECT count(*)::text AS n, sum(i.fee_amount_irr)::text AS amount, ${LIABLE}
       FROM volume_correction v JOIN invoice i ON i.invoice_id = v.invoice_id
      WHERE ${within("v.withdrawn_at")} AND ${SIDE("i")}`, args, db);
  const debts = await query<{ state: string; n: string; amount: string | null; without_invoice: string; parties: string }>(
    `SELECT ${DEBT_STATE_SQL} AS state, count(*)::text AS n, sum(i.fee_amount_irr)::text AS amount,
            count(*) FILTER (WHERE i.invoice_id IS NULL)::text AS without_invoice, count(DISTINCT d.liable_party_id)::text AS parties
       FROM fee_debt d LEFT JOIN invoice i ON i.allocation_id = d.allocation_id AND i.liable_side = d.liable_side
      WHERE ${within("d.established_at")} AND ${SIDE("d")} GROUP BY 1 ORDER BY 1`, args, db);
  const days = await query<{ day: string; measure: string; n: string; amount: string; parties: string }>(
    `SELECT day, measure, count(*)::text AS n, sum(amount)::text AS amount, count(DISTINCT party)::text AS parties FROM (
       SELECT ${tehranDay("i.issued_at")} AS day, 'invoicesIssued' AS measure, i.fee_amount_irr AS amount, i.liable_party_id AS party FROM invoice i WHERE ${within("i.issued_at")} AND ${SIDE("i")}
       UNION ALL SELECT ${tehranDay("s.confirmed_at")}, 'paymentsConfirmed', i.fee_amount_irr, i.liable_party_id FROM invoice_settlement s JOIN invoice i ON i.invoice_id = s.invoice_id
        WHERE ${within("s.confirmed_at")} AND ${UNWITHDRAWN} AND ${SIDE("i")}
     ) x GROUP BY day, measure ORDER BY day, measure`, args, db);

  const money = (value: string | null) => value ?? "0";
  return {
    ...(await head(range, clockFn, db)),
    filters: { liableSide: side },
    currency: "IRR",
    /** Invoices issued in the range, by side, tariff model and status as read. */
    invoicesIssued: breakdown(issued.map((r) => ({ liableSide: r.liable_side, tariffModel: r.tariff_model, status: r.status, ...figure(r.parties, { count: Number(r.n), feeAmount: r.amount }) })), issued.map((r) => r.parties), ["count", "feeAmount"]),
    /** Invoices issued up to the end of the range and not settled or voided, as read. */
    invoicesOpen: figure(open.parties, { count: Number(open.n), feeAmount: money(open.amount), oldestIssuedAt: iso(open.oldest) }),
    /** Payment confirmations made in the range that are still in force. */
    paymentsConfirmed: figure(confirmed.parties, { count: Number(confirmed.n), feeAmount: money(confirmed.amount) }),
    /** Payment confirmations withdrawn in the range. No reason and no operator. */
    confirmationsWithdrawn: figure(withdrawn.parties, { count: Number(withdrawn.n), feeAmount: money(withdrawn.amount) }),
    /** Debts of transactions established in the range, by their state as read. */
    debts: breakdown(debts.map((r) => ({ state: r.state, ...figure(r.parties, { count: Number(r.n), feeAmount: r.amount, withoutInvoice: Number(r.without_invoice) }) })), debts.map((r) => r.parties), ["count", "feeAmount", "withoutInvoice"]),
    /** Per day and measure (`invoicesIssued`, `paymentsConfirmed`). */
    days: breakdown(days.map((r) => ({ day: r.day, measure: r.measure, ...figure(r.parties, { count: Number(r.n), feeAmount: r.amount }) })), days.map((r) => r.parties), ["count", "feeAmount"], (x) => String((x as { measure?: string; toState?: string }).measure ?? (x as { toState?: string }).toState)),
  };
}

/** The invoices issued in the range. No liable party is part of a row. */
export async function invoiceRecords(input: Input, forExport: boolean, clockFn: ClockFn = dbClock) {
  const db = getPool();
  const range = reportRange(input);
  const side = oneOf(input.liableSide, SIDES, "liableSide");
  const status = oneOf(input.status, INVOICE_STATUS, "status");
  const { limit, offset } = paging(input, forExport);
  const rows = await query<{
    invoice_number: string; allocation_id: string; opportunity_id: string; liable_side: string; tariff_model: string; status: string;
    amount: string; issued_at: Date; settled_at: Date | null;
  }>(
    `SELECT i.invoice_number, i.allocation_id, i.opportunity_id, i.liable_side, i.tariff_model, i.status, i.fee_amount_irr::text AS amount, i.issued_at, i.settled_at
       FROM invoice i
      WHERE ${within("i.issued_at")} AND ($3::text IS NULL OR i.liable_side = $3) AND ($4::text IS NULL OR i.status = $4)
      ORDER BY i.issued_at, i.invoice_id LIMIT $5 OFFSET $6`, [range.from, range.to, side, status, limit, offset], db);
  return {
    ...(await head(range, clockFn, db)),
    filters: { liableSide: side, status },
    currency: "IRR",
    ...page(rows.map((r) => ({
      invoiceNumber: r.invoice_number, allocationId: r.allocation_id, opportunityId: r.opportunity_id, liableSide: r.liable_side,
      tariffModel: r.tariff_model, status: r.status, feeAmount: r.amount, issuedAt: r.issued_at.toISOString(), settledAt: iso(r.settled_at),
    })), forExport, limit, offset),
  };
}

/** The debts of transactions established in the range. No liable party is part of a row. */
export async function debtRecords(input: Input, forExport: boolean, clockFn: ClockFn = dbClock) {
  const db = getPool();
  const range = reportRange(input);
  const side = oneOf(input.liableSide, SIDES, "liableSide");
  const state = oneOf(input.state, DEBT_STATE, "state");
  const { limit, offset } = paging(input, forExport);
  const rows = await query<{
    debt_id: string; allocation_id: string; liable_side: string; state: string; amount: string | null;
    established_at: Date; due_at: Date | null; restriction_paused: boolean; closed_at: Date | null;
  }>(
    `SELECT * FROM (
       SELECT d.debt_id, d.allocation_id, d.liable_side, ${DEBT_STATE_SQL} AS state, i.fee_amount_irr::text AS amount,
              d.established_at, d.due_at, d.restriction_paused, d.closed_at
         FROM fee_debt d LEFT JOIN invoice i ON i.allocation_id = d.allocation_id AND i.liable_side = d.liable_side
        WHERE ${within("d.established_at")} AND ($3::text IS NULL OR d.liable_side = $3)) x
      WHERE ($4::text IS NULL OR x.state = $4)
      ORDER BY x.established_at, x.debt_id LIMIT $5 OFFSET $6`, [range.from, range.to, side, state, limit, offset], db);
  return {
    ...(await head(range, clockFn, db)),
    filters: { liableSide: side, state },
    currency: "IRR",
    ...page(rows.map((r) => ({
      debtId: r.debt_id, allocationId: r.allocation_id, liableSide: r.liable_side, state: r.state, feeAmount: r.amount,
      establishedAt: r.established_at.toISOString(), dueAt: iso(r.due_at), paused: r.restriction_paused, closedAt: iso(r.closed_at),
    })), forExport, limit, offset),
  };
}
