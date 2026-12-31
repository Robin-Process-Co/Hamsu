/**
 * Read models for the Admin communication pages. They carry masked contact values only.
 * The caller must have verified the operator and its permission (D-161); no route exists yet.
 */
import { query, withTransaction } from "../infra/db";
import { badRequest, notFound } from "../infra/errors";
import { audit } from "./audit";

const STATUSES = ["pending", "sending", "accepted", "delivered", "failed", "expired", "unknown", "cancelled"];

export type Page = { limit?: number; before?: string };

function paging(page: Page): { limit: number; before: Date | null } {
  const limit = page.limit ?? 25;
  const before = page.before ? new Date(page.before) : null;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || (before && Number.isNaN(before.getTime()))) {
    throw badRequest("VALIDATION_FAILED", "limit must be 1 to 100 and before a time");
  }
  return { limit, before };
}

/** Stops the escalation of one open incident. A repeat changes nothing. */
export async function acknowledgeIncident(operatorId: string, incidentId: unknown) {
  if (typeof incidentId !== "string" || !incidentId || incidentId.length > 200) {
    throw badRequest("VALIDATION_FAILED", "incidentId is required");
  }
  return withTransaction(async (db) => {
    const incident = (await query<{ acknowledged_at: Date | null; recovered_at: Date | null }>(
      "SELECT acknowledged_at, recovered_at FROM incident WHERE incident_id = $1 FOR UPDATE", [incidentId], db,
    ))[0];
    if (!incident) throw notFound("Unknown incident");
    if (!incident.acknowledged_at && !incident.recovered_at) {
      await db.query(
        "UPDATE incident SET acknowledged_at = clock_timestamp(), acknowledged_by = $2 WHERE incident_id = $1",
        [incidentId, operatorId],
      );
      await audit(db, operatorId, "incident.acknowledge", "incident", incidentId);
    }
    return { acknowledged: true };
  });
}

/** Incidents, newest first, with the number of mandatory deliveries that did not succeed. */
export async function listIncidents(page: Page & { openOnly?: boolean } = {}) {
  const { limit, before } = paging(page);
  return query(
    `SELECT i.incident_id AS "incidentId", i.kind, i.cause, i.pending_files AS "pendingFiles", i.pending_files_partial AS "pendingFilesPartial", i.affected_service AS "affectedService", i.started_at AS "startedAt",
            i.blocked_at AS "blockedAt", i.recovered_at AS "recoveredAt",
            -- NULL is "unknown": no usable list came with the critical event.
            CASE WHEN i.blocked_at IS NULL THEN false
                 WHEN i.restriction_unclear THEN NULL
                 ELSE cardinality(i.restricted_operations) > 0
            END AS "restricted",
            i.restricted_operations AS "restrictedOperations",
            i.reminder_sent_at AS "reminderSentAt",
            i.acknowledged_at AS "acknowledgedAt",
            COUNT(n.*) FILTER (WHERE n.channel <> 'in_app' AND (n.status IN ('failed', 'expired', 'unknown') OR n.delivery_state = 'failed'))::int AS "undelivered",
            COUNT(n.*) FILTER (WHERE n.channel <> 'in_app' AND n.status IN ('pending', 'sending'))::int AS "pending"
       FROM incident i LEFT JOIN notification_record n ON n.incident_id = i.incident_id
      WHERE ($1::timestamptz IS NULL OR i.started_at < $1) AND (NOT $2::boolean OR i.recovered_at IS NULL)
      GROUP BY i.incident_id
      ORDER BY i.started_at DESC LIMIT $3`,
    [before, page.openOnly ?? false, limit],
  );
}

export async function listDeliveries(page: Page & { status?: string; incidentId?: string } = {}) {
  const { limit, before } = paging(page);
  if (page.status && !STATUSES.includes(page.status)) throw badRequest("VALIDATION_FAILED", "unknown status");
  return query(
    `SELECT n.notification_id AS "notificationId", n.event_type AS "eventType", n.incident_id AS "incidentId",
            n.channel, n.status, n.failure_code AS "failureCode", n.attempt_count AS "attemptCount",
            n.template_version AS "templateVersion", n.created_at AS "createdAt", c.label AS "recipientLabel",
            n.cancelled_at AS "cancelledAt", n.delivery_state AS "deliveryState",
            CASE n.channel WHEN 'sms' THEN c.phone_masked WHEN 'email' THEN c.email_masked END AS "recipient"
       FROM notification_record n LEFT JOIN operational_contact c ON c.contact_id = n.contact_id
      WHERE ($1::timestamptz IS NULL OR n.created_at < $1)
        AND ($2::text IS NULL OR n.status = $2) AND ($3::text IS NULL OR n.incident_id = $3)
      ORDER BY n.created_at DESC LIMIT $4`,
    [before, page.status ?? null, page.incidentId ?? null, limit],
  );
}
