/**
 * Report figures of support and messages (D-357), as `kpi-definitions.md` §8 proposes them while the owner
 * reviews them. Aggregates only: no person, number, address, subject or text is in an answer.
 */
import { query } from "../infra/db";
import { badRequest } from "../infra/errors";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 366;
const STATUSES = ["new", "in_progress", "waiting_for_customer", "resolved", "closed"];
const PRIORITIES = ["critical", "high", "normal", "low"];
const CHANNELS = ["sms", "email", "in_app"];

export type Period = { from?: unknown; to?: unknown };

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

/** `column` lies in the period. $1 and $2 are its first and last day. */
const within = (column: string) =>
  `${column} >= ($1::date)::timestamp AT TIME ZONE 'Asia/Tehran' AND ${column} < ($2::date + 1)::timestamp AT TIME ZONE 'Asia/Tehran'`;

/** P-01 to P-03: tickets opened, closed and reopened, first responses in time, and what waits at the end of the period. */
export async function supportFigures(input: Period & { priority?: unknown; category?: unknown; status?: unknown }) {
  const range = period(input);
  const priority = oneOf(input.priority, PRIORITIES, "priority");
  const status = oneOf(input.status, STATUSES, "status");
  const category = typeof input.category === "string" && input.category !== "" ? input.category.slice(0, 100) : null;
  const filter = "($3::text IS NULL OR t.priority = $3) AND ($4::text IS NULL OR t.category = $4) AND ($5::text IS NULL OR t.status = $5)";
  const values = [...range, priority, category, status];
  const counted = (where: string) => query<{ priority: string; category: string | null; count: number }>(
    `SELECT t.priority, t.category, COUNT(*)::int AS count FROM customer_ticket t
      WHERE ${where} AND ${filter} GROUP BY t.priority, t.category ORDER BY t.priority, t.category`, values,
  );
  const opened = await counted(within("t.created_at"));
  const closed = await counted(within("t.closed_at"));
  const [{ reopened }] = await query<{ reopened: number }>(
    `SELECT COUNT(*)::int AS reopened FROM customer_ticket_history h JOIN customer_ticket t USING (ticket_id)
      WHERE h.action = 'reopen' AND ${within("h.occurred_at")} AND ${filter}`, values,
  );
  // A deadline still ahead is not judged yet. A ticket without one is counted apart.
  const [response] = await query<{ due: number; onTime: number; withoutDeadline: number }>(
    `SELECT COUNT(*) FILTER (WHERE ${within("t.first_response_due_at")} AND t.first_response_due_at <= clock_timestamp())::int AS due,
            COUNT(*) FILTER (WHERE ${within("t.first_response_due_at")} AND t.first_response_due_at <= clock_timestamp()
                                   AND t.first_responded_at <= t.first_response_due_at)::int AS "onTime",
            COUNT(*) FILTER (WHERE t.first_response_due_at IS NULL AND ${within("t.created_at")})::int AS "withoutDeadline"
       FROM customer_ticket t WHERE ${filter}`, values,
  );
  // As the tickets stand now; past states are not rebuilt.
  const waiting = await query<{ status: string; priority: string; age: string; count: number }>(
    `SELECT t.status, t.priority,
            CASE WHEN clock_timestamp() - t.created_at <= interval '1 day' THEN 'day'
                 WHEN clock_timestamp() - t.created_at <= interval '7 days' THEN 'week' ELSE 'older' END AS age,
            COUNT(*)::int AS count
       FROM customer_ticket t
      WHERE t.status <> 'closed' AND t.created_at < ($2::date + 1)::timestamp AT TIME ZONE 'Asia/Tehran' AND $1::date IS NOT NULL
        AND ${filter}
      GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`, values,
  );
  return { from: range[0], to: range[1], computedAt: new Date(), opened, closed, reopened, response, waiting };
}

/** P-04 and P-05: messages by channel, template and outcome, and code messages by outcome. "Accepted" is never counted as delivered. */
export async function messageFigures(input: Period & { channel?: unknown }) {
  const range = period(input);
  const channel = oneOf(input.channel, CHANNELS, "channel");
  const messages = await query<{ channel: string; template: string; outcome: string; count: number }>(
    `SELECT channel, COALESCE(template_key, event_type) AS template,
            CASE WHEN status = 'delivered' OR delivery_state = 'delivered' THEN 'delivered'
                 WHEN status = 'failed' OR delivery_state = 'failed' THEN 'failed'
                 WHEN status IN ('pending', 'sending') THEN 'waiting'
                 ELSE status END AS outcome,
            COUNT(*)::int AS count
       FROM notification_record
      WHERE ${within("created_at")} AND ($3::text IS NULL OR channel = $3)
      GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`, [...range, channel],
  );
  const codes = channel && channel !== "sms" ? [] : await query<{ kind: string; outcome: string; count: number }>(
    `SELECT kind, outcome, COUNT(*)::int AS count FROM sms_access_code_send
      WHERE ${within("created_at")} GROUP BY 1, 2 ORDER BY 1, 2`, range,
  );
  return { from: range[0], to: range[1], computedAt: new Date(), messages, codes };
}
