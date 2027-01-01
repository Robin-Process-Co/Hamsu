/**
 * Records that a support target is approaching its deadline or has passed it, using the
 * database clock, and, when switched on, queues the message of an overdue first response.
 * Nothing is assigned and nobody is added as a recipient.
 */
import { randomUUID } from "crypto";
import { DELIVERY_TTL_HOURS } from "../alerts/incidents";
import { DELIVERY_LOCALE, renderTemplate } from "../delivery/templates";
import { query, withTransaction } from "../infra/db";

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
  // A queued message is followed in its records: once none waits, a provider has taken one or all of them failed.
  // "accepted" is the provider's answer and not a delivery.
  return query(
    `SELECT e.target, e.level, e.due_at AS "dueAt", e.recorded_at AS "recordedAt",
            CASE WHEN e.notification_status <> 'pending' OR m.waiting THEN e.notification_status
                 WHEN m.accepted THEN 'accepted' WHEN m.unsure THEN 'unknown'
                 WHEN m.cancelled THEN 'cancelled' ELSE 'failed' END AS "notification"
       FROM support_escalation e
       CROSS JOIN LATERAL (
         SELECT COALESCE(bool_or(n.status IN ('pending', 'sending')), false) AS waiting,
                COALESCE(bool_or(n.status = 'accepted'), false) AS accepted,
                COALESCE(bool_or(n.status = 'unknown'), false) AS unsure,
                COALESCE(bool_and(n.status = 'cancelled'), false) AS cancelled
           FROM notification_record n
          WHERE n.event_type = '${OVERDUE}' AND n.channel <> 'in_app' AND n.dedupe_key = 'support:' || e.ticket_id || ':first_response:'
                || to_char(e.due_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) m
      WHERE e.ticket_id = $1 ORDER BY e.recorded_at, e.target, e.level LIMIT 50`,
    [ticketId],
  );
}

/** A breach older than this when sending is switched on is not announced. */
const ANNOUNCE_WITHIN_HOURS = 24;
const OVERDUE = "support.response_overdue";

/**
 * Queues the message of an overdue first response (OD-114): the Admin feed and e-mail to the members of the
 * policy's escalation group, SMS only for a critical ticket. Off until `SUPPORT_ESCALATION_MESSAGES_ENABLED`
 * is `true`; a text that is not published and a missing or unverified recipient are recorded as failures.
 * The message names the ticket reference and nothing of its content.
 */
export async function sendEscalations(): Promise<number> {
  if (process.env.SUPPORT_ESCALATION_MESSAGES_ENABLED !== "true") return 0;
  return withTransaction(async (db) => {
    const due = await query<{ ticketId: string; dueAt: Date; dueExact: string; groupId: string | null; reference: string; priority: string }>(
      `SELECT e.ticket_id AS "ticketId", e.due_at AS "dueAt", e.due_at::text AS "dueExact", e.group_id AS "groupId", 'T-' || t.number AS reference, t.priority
         FROM support_escalation e JOIN customer_ticket t ON t.ticket_id = e.ticket_id
        WHERE e.target = 'first_response' AND e.level = 'breached' AND e.notification_status = 'not_enabled'
          AND e.recorded_at > clock_timestamp() - make_interval(hours => $1)
          AND t.status <> 'closed' AND t.first_responded_at IS NULL
          -- Not a deadline the ticket no longer has, as after its priority was lowered.
          AND t.first_response_due_at = e.due_at
        ORDER BY e.recorded_at LIMIT 20 FOR UPDATE OF e SKIP LOCKED`,
      [ANNOUNCE_WITHIN_HOURS], db,
    );
    for (const item of due) {
      let queued = 0;
      const insert = async (
        channel: "in_app" | "email" | "sms", kind: "admin_feed" | "operational_contact" | "none",
        contactId: string | null, failure: string | null,
      ) => {
        const message = await renderTemplate(db, OVERDUE, channel, { reference: item.reference });
        const code = failure ?? (message ? null : "TEMPLATE_NOT_APPROVED");
        const status = code ? "failed" : kind === "admin_feed" ? "delivered" : "pending";
        if (status === "pending") queued++;
        await db.query(
          `INSERT INTO notification_record
             (notification_id, class, event_type, dedupe_key, recipient_kind, contact_id, channel, locale,
              template_version, subject, body, status, failure_code, expires_at, route_event_type, template_key)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
                   clock_timestamp() + make_interval(hours => $14), $15, $3)
           ON CONFLICT DO NOTHING`,
          [randomUUID(), item.priority === "critical" ? "critical" : "non_critical", OVERDUE,
            `support:${item.ticketId}:first_response:${item.dueAt.toISOString()}`, kind, contactId, channel,
            message?.locale ?? DELIVERY_LOCALE, message?.version ?? 0, message?.subject ?? null, message?.body ?? "",
            status, code, DELIVERY_TTL_HOURS, item.groupId ? `support-group:${item.groupId}` : null],
        );
      };
      await insert("in_app", "admin_feed", null, null);
      for (const channel of item.priority === "critical" ? (["email", "sms"] as const) : (["email"] as const)) {
        const column = channel === "sms" ? "phone" : "email";
        const recipients = await query<{ id: string; verified: boolean }>(
          `SELECT c.contact_id AS id, c.${column}_verified_at IS NOT NULL AS verified
             FROM recipient_group g
             JOIN recipient_group_member m ON m.group_id = g.group_id
             JOIN operational_contact c ON c.contact_id = m.contact_id AND c.active AND c.${column}_cipher IS NOT NULL
            WHERE g.group_id = $1 AND g.active`,
          [item.groupId], db,
        );
        if (!recipients.length) await insert(channel, "none", null, "NO_RECIPIENT");
        for (const r of recipients) await insert(channel, "operational_contact", r.id, r.verified ? null : "CONTACT_UNVERIFIED");
      }
      // A Date keeps milliseconds only; the row is found by the instant as the database wrote it.
      const marked = await db.query(
        `UPDATE support_escalation SET notification_status = $3
          WHERE ticket_id = $1 AND due_at = $2 AND target = 'first_response' AND level = 'breached'`,
        [item.ticketId, item.dueExact, queued ? "pending" : "failed"],
      );
      if (marked.rowCount !== 1) throw new Error("the breach of an overdue message was not found again");
    }
    return due.length;
  });
}
