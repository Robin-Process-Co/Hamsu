/**
 * Report figures of support and messages (D-357), as `kpi-definitions.md` §9 proposes them while the owner
 * reviews them. Aggregates only: no person, number, address, subject or text is in an answer.
 *
 * Small groups (rule 0.6, applied by a MasterAgent ruling as a proposal the owner may relax): a count from 1
 * to 4 is answered as "<5". Every figure is a breakdown without a total, so that a hidden count cannot be
 * taken from a total minus the other groups; a value that a status filter would give away by subtraction is
 * hidden too. Comparing two overlapping periods is not covered.
 */
import type { PoolClient } from "pg";
import { query, withTransaction } from "../infra/db";
import { badRequest } from "../infra/errors";

const DAY = /^20\d{2}-\d{2}-\d{2}$/;
const MAX_DAYS = 366;
const STATUSES = ["new", "in_progress", "waiting_for_customer", "resolved", "closed"];
const PRIORITIES = ["critical", "high", "normal", "low"];
const CHANNELS = ["sms", "email", "in_app"];
const SMALL_BELOW = 5;

export type Period = { from?: unknown; to?: unknown };
export type Count = number | "<5";

const small = (n: number) => n > 0 && n < SMALL_BELOW;
const masked = (n: number): Count => (small(n) ? "<5" : n);
const MARKS = { definition: "draft", smallGroups: { threshold: SMALL_BELOW, status: "proposal" } } as const;

/** Both days are included and are calendar days in Tehran. */
function period({ from, to }: Period): [string, string] {
  const day = (value: unknown): number => {
    const at = typeof value === "string" && DAY.test(value) ? Date.parse(`${value}T00:00:00Z`) : NaN;
    // A day that does not exist is rolled over by the parser: it is refused.
    return !Number.isNaN(at) && new Date(at).toISOString().startsWith(value as string) ? at : NaN;
  };
  const days = (day(to) - day(from)) / 86_400_000;
  if (!(days >= 0 && days < MAX_DAYS)) throw badRequest("VALIDATION_FAILED", `from and to must be days, at most ${MAX_DAYS} apart`);
  return [from as string, to as string];
}

function oneOf(value: unknown, allowed: string[], field: string): string | null {
  if (value === undefined || value === "") return null;
  if (typeof value !== "string" || !allowed.includes(value)) throw badRequest("VALIDATION_FAILED", `unknown ${field}`);
  return value;
}

/** One snapshot for all figures of an answer, and no long-running read. */
const snapshot = <T>(read: (db: PoolClient) => Promise<T>) => withTransaction(async (db) => {
  await db.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
  await db.query("SET LOCAL statement_timeout = '10s'");
  return read(db);
});

/** `column` lies in the period. $1 and $2 are its first and last day. */
const within = (column: string) =>
  `${column} >= ($1::date)::timestamp AT TIME ZONE 'Asia/Tehran' AND ${column} < ($2::date + 1)::timestamp AT TIME ZONE 'Asia/Tehran'`;

type Group = { priority: string; category: string | null };

/** P-01 to P-03: tickets opened, closed and reopened, first responses in time, and what waits at the end of the period. */
export async function supportFigures(input: Period & { priority?: unknown; category?: unknown; status?: unknown }) {
  const range = period(input);
  const priority = oneOf(input.priority, PRIORITIES, "priority");
  const status = oneOf(input.status, STATUSES, "status");
  const category = typeof input.category === "string" && input.category !== "" ? input.category : null;
  if (category !== null && (category.length > 100 || category.includes("\u0000"))) {
    throw badRequest("VALIDATION_FAILED", "unknown category");
  }
  const values = [...range, priority, category, status];
  const filter = "($3::text IS NULL OR t.priority = $3) AND ($4::text IS NULL OR t.category = $4)";
  const inStatus = "($5::text IS NULL OR t.status = $5)";
  /** Per priority and category: how many match, and how many would match without the status filter. */
  const counted = async (db: PoolClient, source: string, where: string) => (await query<Group & { count: number; any: number }>(
    `SELECT t.priority, t.category, COUNT(*) FILTER (WHERE ${inStatus})::int AS count, COUNT(*)::int AS "any"
       FROM ${source} WHERE ${where} AND ${filter} AND $1::date <= $2::date
      GROUP BY t.priority, t.category ORDER BY t.priority, t.category`, values, db,
  )).filter((row) => row.count > 0).map((row) => ({
    priority: row.priority, category: row.category, count: small(row.any - row.count) ? "<5" as const : masked(row.count),
  }));
  // Closures and reopenings are read from the history: the ticket keeps only its latest closing time.
  const history = "customer_ticket_history h JOIN customer_ticket t USING (ticket_id)";

  return snapshot(async (db) => {
    const opened = await counted(db, "customer_ticket t", within("t.created_at"));
    const closed = await counted(db, history, `h.action = 'status' AND h.to_status = 'closed' AND ${within("h.occurred_at")}`);
    const reopened = await counted(
      db, history,
      `(h.action = 'reopen' OR (h.action = 'status' AND h.from_status IN ('resolved', 'closed') AND h.to_status NOT IN ('resolved', 'closed')))
        AND ${within("h.occurred_at")}`,
    );
    // A deadline still ahead is not judged yet. A ticket without one is counted apart.
    const due = `${within("t.first_response_due_at")} AND t.first_response_due_at <= clock_timestamp()`;
    const response = (await query<Group & Record<"due" | "onTime" | "withoutDeadline" | "anyDue" | "anyOnTime" | "anyWithout", number>>(
      `SELECT t.priority, t.category,
              COUNT(*) FILTER (WHERE ${inStatus} AND ${due})::int AS due,
              COUNT(*) FILTER (WHERE ${inStatus} AND ${due} AND t.first_responded_at <= t.first_response_due_at)::int AS "onTime",
              COUNT(*) FILTER (WHERE ${inStatus} AND t.first_response_due_at IS NULL AND ${within("t.created_at")})::int AS "withoutDeadline",
              COUNT(*) FILTER (WHERE ${due})::int AS "anyDue",
              COUNT(*) FILTER (WHERE ${due} AND t.first_responded_at <= t.first_response_due_at)::int AS "anyOnTime",
              COUNT(*) FILTER (WHERE t.first_response_due_at IS NULL AND ${within("t.created_at")})::int AS "anyWithout"
         FROM customer_ticket t WHERE ${filter} GROUP BY 1, 2 ORDER BY 1, 2`, values, db,
    )).filter((r) => r.due + r.withoutDeadline > 0).map((r) => {
      const hidden = (count: number, any: number) => small(count) || small(any - count);
      return {
        priority: r.priority, category: r.category,
        due: hidden(r.due, r.anyDue) ? "<5" as const : r.due,
        // The late ones are the difference of the two, so they hide this one as well.
        onTime: hidden(r.onTime, r.anyOnTime) || small(r.due - r.onTime) || small(r.due) ? "<5" as const : r.onTime,
        withoutDeadline: hidden(r.withoutDeadline, r.anyWithout) ? "<5" as const : r.withoutDeadline,
      };
    });
    // As the tickets stand now; past states are not rebuilt.
    const waiting = (await query<Group & { status: string; age: string; count: number }>(
      `SELECT t.status, t.priority, t.category,
              CASE WHEN clock_timestamp() - t.created_at <= interval '1 day' THEN 'day'
                   WHEN clock_timestamp() - t.created_at <= interval '7 days' THEN 'week' ELSE 'older' END AS age,
              COUNT(*)::int AS count
         FROM customer_ticket t
        WHERE t.status <> 'closed' AND t.created_at < ($2::date + 1)::timestamp AT TIME ZONE 'Asia/Tehran' AND $1::date IS NOT NULL
          AND ${filter} AND ${inStatus}
        GROUP BY 1, 2, 3, 4 ORDER BY 1, 2, 3, 4`, values, db,
    )).map((row) => ({ ...row, count: masked(row.count) }));
    return {
      ...MARKS, from: range[0], to: range[1], filters: { priority, category, status }, computedAt: new Date(),
      opened, closed, reopened, response, waiting,
    };
  });
}

/** P-04 and P-05: messages by channel, template and outcome, and code messages by outcome. "Accepted" is never counted as delivered. */
export async function messageFigures(input: Period & { channel?: unknown }) {
  const range = period(input);
  const channel = oneOf(input.channel, CHANNELS, "channel");
  return snapshot(async (db) => {
    const messages = (await query<{ channel: string; template: string; outcome: string; count: number }>(
      `SELECT channel, COALESCE(template_key, event_type) AS template,
              CASE WHEN status = 'delivered' OR delivery_state = 'delivered' THEN 'delivered'
                   WHEN status = 'failed' OR delivery_state = 'failed' THEN 'failed'
                   WHEN status IN ('pending', 'sending') THEN 'waiting'
                   ELSE status END AS outcome,
              COUNT(*)::int AS count
         FROM notification_record
        WHERE ${within("created_at")} AND ($3::text IS NULL OR channel = $3)
        GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`, [...range, channel], db,
    )).map((row) => ({ ...row, count: masked(row.count) }));
    // Codes are SMS only: under another channel there is no figure, which is not the same as none sent.
    // A send that never recorded its result is unknown.
    const codes = channel && channel !== "sms" ? null : (await query<{ kind: string; outcome: string; count: number }>(
      `SELECT kind, CASE WHEN outcome = 'sending' THEN 'unknown' ELSE outcome END AS outcome, COUNT(*)::int AS count
         FROM sms_access_code_send WHERE ${within("created_at")} GROUP BY 1, 2 ORDER BY 1, 2`, range, db,
    )).map((row) => ({ ...row, count: masked(row.count) }));
    return { ...MARKS, from: range[0], to: range[1], filters: { channel }, computedAt: new Date(), messages, codes };
  });
}
