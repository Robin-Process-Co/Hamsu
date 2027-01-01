import { getPool, query, type Db } from "../infra/db";
import { badRequest, conflict } from "../infra/errors";

/**
 * Report reads of this service (Decision D-357; figures O-01 to O-03, O-05 to O-08 and O-10 of
 * `Docs/proposals/kpi-definitions.md`, contract: `Docs/proposals/report-reads.md`).
 *
 * Read only. A figure is an aggregate and a record is listed without the organizer, an account,
 * a title or any text the organizer wrote. The rules of the range, the paging and the export are
 * the same as in the report reads of `competition-service`.
 */
export const REPORT_TIME_ZONE = "Asia/Tehran";
/** Proposed longest range of one report, in days. To be confirmed with the definitions. */
export const REPORT_MAX_DAYS = 366;
export const REPORT_PAGE_ROWS = 200;
export const REPORT_EXPORT_ROWS = 10_000;

type Input = Record<string, unknown>;
export type ReportRange = { from: string; to: string };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
function day(value: unknown, name: string): string {
  // From 2000 on: an earlier day reports nothing here, and a year the database cannot hold is not passed to it.
  if (typeof value !== "string" || !DAY.test(value) || value < "2000-01-01" || Number.isNaN(Date.parse(`${value}T00:00:00Z`)) ||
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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function uuid(value: unknown, name: string): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !UUID.test(value)) throw badRequest("REPORT_FILTER_INVALID", `"${name}" is not a known value`);
  return value;
}

const within = (col: string) =>
  `(${col} >= ($1::date)::timestamp AT TIME ZONE '${REPORT_TIME_ZONE}' AND ${col} < ($2::date + 1)::timestamp AT TIME ZONE '${REPORT_TIME_ZONE}')`;
const tehranDay = (col: string) => `to_char(${col} AT TIME ZONE '${REPORT_TIME_ZONE}', 'YYYY-MM-DD')`;
const iso = (value: Date | null) => (value ? value.toISOString() : null);

async function head(range: ReportRange, db: Db) {
  const [now] = await query<{ now: Date }>("SELECT clock_timestamp() AS now", [], db);
  return { definition: "draft", smallGroups: { threshold: REPORT_SMALL_GROUP, status: "proposal" }, from: range.from, to: range.to, timeZone: REPORT_TIME_ZONE, computedAt: now.now.toISOString() };
}

/**
 * KPI rule 6, a proposal to be confirmed with the definitions: a group made of one to four organizers
 * shows no number, also under a filter. Its count reads "<5" only when the count itself is one to
 * four; every other number of the group reads "hidden" (a time becomes null), so that "<5" is never
 * a false statement. An empty group is zero and every other group is exact. This does not make a
 * small group impossible to work out from other figures or periods; the contract says so.
 */
export const REPORT_SMALL_GROUP = 5;
export const SMALL = "<5";
export const HIDDEN = "hidden";
type Figure<T> = { [K in keyof T]: T[K] | typeof SMALL | typeof HIDDEN | null };
const DECIMAL = /^-?\d+(\.\d+)?$/;
function figure<T extends { count: number }>(parties: string | number, values: T): Figure<T> {
  const n = Number(parties);
  if (!(n > 0 && n < REPORT_SMALL_GROUP)) return values as Figure<T>;
  const out = {} as Record<string, unknown>;
  for (const [key, value] of Object.entries(values)) {
    if (key === "count") out[key] = values.count < REPORT_SMALL_GROUP ? SMALL : HIDDEN;
    else out[key] = typeof value === "number" || (typeof value === "string" && DECIMAL.test(value)) ? HIDDEN : null;
  }
  return out as Figure<T>;
}

const MODES = ["auction", "tender"] as const;
const STATES = ["Draft", "Pending approval", "Published", "Active", "Ended", "Allocating", "Closed, allocated", "Closed, no winner", "Cancelled"] as const;

/**
 * Opportunities of a range: every change of state that happened in it, the volume offered by the
 * competitions that started, closures without a winner by reason and cancellations by cause.
 *
 * The history also holds rows that record an event without a change of state (a refused
 * activation, for instance); they are left out. Everything is counted by the time of the change
 * in the history; mode, category, unit and quantity are read from the opportunity as it is now.
 */
export async function opportunityReport(input: Input) {
  const db = getPool();
  const range = reportRange(input);
  const mode = oneOf(input.mode, MODES, "mode");
  const category = uuid(input.categoryId, "categoryId");
  const args = [range.from, range.to, mode, category];
  const FILTER = "($3::text IS NULL OR o.competition_mode = $3) AND ($4::uuid IS NULL OR o.category_id = $4)";
  const HISTORY = "FROM opportunity_state_history h JOIN opportunity o ON o.opportunity_id = h.opportunity_id";
  const CHANGED = "h.from_state IS DISTINCT FROM h.to_state";

  const PARTIES = "count(DISTINCT o.organizer_party_id)::text AS parties";
  const changes = await query<{ from_state: string | null; to_state: string; mode: string | null; remainder: boolean; n: string; parties: string }>(
    `SELECT h.from_state, h.to_state, o.competition_mode AS mode, o.is_remainder AS remainder, count(*)::text AS n, ${PARTIES}
       ${HISTORY} WHERE ${CHANGED} AND ${within("h.occurred_at")} AND ${FILTER} GROUP BY 1, 2, 3, 4 ORDER BY 2, 1, 3, 4`, args, db);
  const offered = await query<{ mode: string | null; unit: string | null; currency: string; n: string; quantity: string; parties: string }>(
    `SELECT o.competition_mode AS mode, o.quantity_unit AS unit, o.transaction_currency AS currency, count(*)::text AS n, sum(o.qcap)::text AS quantity, ${PARTIES}
       ${HISTORY} WHERE ${CHANGED} AND h.to_state = 'Active' AND ${within("h.occurred_at")} AND ${FILTER} GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`, args, db);
  const noWinner = await query<{ reason: string | null; n: string; parties: string }>(
    `SELECT o.closure_reason AS reason, count(*)::text AS n, ${PARTIES}
       ${HISTORY} WHERE ${CHANGED} AND h.to_state = 'Closed, no winner' AND ${within("h.occurred_at")} AND ${FILTER} GROUP BY 1 ORDER BY 1`, args, db);
  const cancelled = await query<{ cause: string; quota: string; n: string; parties: string }>(
    `SELECT c.cause, c.quota_restoration AS quota, count(*)::text AS n, ${PARTIES}
       FROM opportunity_cancellation c JOIN opportunity o ON o.opportunity_id = c.opportunity_id
      WHERE ${within("c.cancelled_at")} AND ${FILTER} GROUP BY 1, 2 ORDER BY 1, 2`, args, db);
  const days = await query<{ day: string; to_state: string; n: string; parties: string }>(
    `SELECT ${tehranDay("h.occurred_at")} AS day, h.to_state, count(*)::text AS n, ${PARTIES}
       ${HISTORY} WHERE ${CHANGED} AND NOT o.is_remainder AND ${within("h.occurred_at")} AND ${FILTER} GROUP BY 1, 2 ORDER BY 1, 2`, args, db);

  return {
    ...(await head(range, db)),
    filters: { mode, categoryId: category },
    /** Changes of state in the range. A resubmission after a rejection counts again. */
    stateChanges: changes.map((r) => ({ fromState: r.from_state, toState: r.to_state, mode: r.mode, remainder: r.remainder, ...figure(r.parties, { count: Number(r.n) }) })),
    /** Competitions that started in the range: count and offered quantity, one line per mode, unit and currency. */
    started: offered.map((r) => ({ mode: r.mode, quantityUnit: r.unit, currency: r.currency, ...figure(r.parties, { count: Number(r.n), offeredQuantity: r.quantity }) })),
    closedWithoutWinner: noWinner.map((r) => ({ reason: r.reason, ...figure(r.parties, { count: Number(r.n) }) })),
    cancelled: cancelled.map((r) => ({ cause: r.cause, quotaRestoration: r.quota, ...figure(r.parties, { count: Number(r.n) }) })),
    /** Changes of state per day, without remainder opportunities. */
    days: days.map((r) => ({ day: r.day, toState: r.to_state, ...figure(r.parties, { count: Number(r.n) }) })),
  };
}

/**
 * The opportunities submitted in the range, by the history of their states: `submitted_at` of an
 * opportunity is overwritten by a resubmission, so it is not what a past period is counted by.
 * No organizer, account, title or free text is part of a row.
 */
export async function opportunityRecords(input: Input, forExport: boolean) {
  const db = getPool();
  const range = reportRange(input);
  const mode = oneOf(input.mode, MODES, "mode");
  const state = oneOf(input.state, STATES, "state");
  const category = uuid(input.categoryId, "categoryId");
  let limit = REPORT_EXPORT_ROWS + 1;
  let offset = 0;
  if (!forExport) {
    const number = (value: unknown, fallback: number, min: number, max: number, name: string) => {
      if (value === undefined || value === "") return fallback;
      const n = Number(value);
      if (!Number.isInteger(n) || n < min || n > max) throw badRequest("REPORT_FILTER_INVALID", `"${name}" is not valid`);
      return n;
    };
    limit = number(input.limit, REPORT_PAGE_ROWS, 1, REPORT_PAGE_ROWS, "limit");
    offset = number(input.offset, 0, 0, 1_000_000, "offset");
  }
  const rows = await query<{
    opportunity_id: string; state: string; competition_mode: string | null; category_id: string | null; transaction_currency: string;
    quantity_unit: string | null; qcap: string; is_remainder: boolean; submitted_in_range: Date; published_at: Date | null;
    start_time: Date | null; end_time: Date | null; closure_reason: string | null;
  }>(
    `SELECT o.opportunity_id, o.state, o.competition_mode, o.category_id, o.transaction_currency, o.quantity_unit, o.qcap::text AS qcap,
            o.is_remainder, s.submitted_in_range, o.published_at, o.start_time, o.end_time, o.closure_reason
       FROM opportunity o
       JOIN (SELECT h.opportunity_id, min(h.occurred_at) AS submitted_in_range FROM opportunity_state_history h
              WHERE h.to_state = 'Pending approval' AND h.from_state IS DISTINCT FROM h.to_state AND ${within("h.occurred_at")} GROUP BY 1) s ON s.opportunity_id = o.opportunity_id
      WHERE ($3::text IS NULL OR o.competition_mode = $3)
        AND ($4::uuid IS NULL OR o.category_id = $4) AND ($5::text IS NULL OR o.state = $5)
      ORDER BY s.submitted_in_range, o.opportunity_id LIMIT $6 OFFSET $7`, [range.from, range.to, mode, category, state, limit, offset], db);
  if (forExport && rows.length > REPORT_EXPORT_ROWS) {
    throw conflict("REPORT_EXPORT_TOO_LARGE", `An export holds at most ${REPORT_EXPORT_ROWS} rows; narrow the range or the filters`, { maxRows: REPORT_EXPORT_ROWS });
  }
  return {
    ...(await head(range, db)),
    filters: { mode, state, categoryId: category },
    rows: rows.map((r) => ({
      opportunityId: r.opportunity_id, state: r.state, mode: r.competition_mode, categoryId: r.category_id, currency: r.transaction_currency,
      quantityUnit: r.quantity_unit, offeredQuantity: r.qcap, remainder: r.is_remainder, submittedAt: r.submitted_in_range.toISOString(),
      publishedAt: iso(r.published_at), startTime: iso(r.start_time), endTime: iso(r.end_time), closureReason: r.closure_reason,
    })),
    ...(forExport ? { complete: true } : { limit, offset }),
  };
}
