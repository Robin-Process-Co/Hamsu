/**
 * Records that a support target is approaching its deadline or has passed it, using the
 * database clock. A record is not a message: nothing is sent and nothing is assigned.
 */
import { query } from "../infra/db";

/** A target met late is still a breach, so a stopped worker loses none. Idempotent. */
export async function recordEscalations(): Promise<number> {
  const rows = await query(
    `WITH target AS (
       SELECT t.ticket_id, t.sla_policy_version AS version, x.target, x.at_risk_at, x.due_at,
              COALESCE(x.done_at, clock_timestamp()) AS reached
         FROM customer_ticket t
         CROSS JOIN LATERAL (VALUES
           ('first_response', t.first_response_at_risk_at, t.first_response_due_at, t.first_responded_at),
           ('resolution', t.resolution_at_risk_at, t.resolution_due_at, t.resolved_at)
         ) AS x (target, at_risk_at, due_at, done_at)
        WHERE t.status <> 'closed' AND x.due_at IS NOT NULL
     )
     INSERT INTO support_escalation (ticket_id, target, level, due_at, policy_version, group_id)
     SELECT c.ticket_id, c.target, l.level, c.due_at, c.version, (p.document -> 'escalation' ->> 'groupId')::uuid
       FROM target c
       JOIN support_policy_version p ON p.version = c.version
       CROSS JOIN LATERAL (VALUES
         ('approaching', c.reached >= c.at_risk_at), ('breached', c.reached > c.due_at)
       ) AS l (level, hit)
      WHERE l.hit
     ON CONFLICT DO NOTHING RETURNING ticket_id`,
  );
  return rows.length;
}

export async function ticketEscalations(ticketId: string) {
  return query(
    `SELECT target, level, due_at AS "dueAt", recorded_at AS "recordedAt", notification_status AS "notification"
       FROM support_escalation WHERE ticket_id = $1 ORDER BY recorded_at, target, level LIMIT 50`,
    [ticketId],
  );
}
