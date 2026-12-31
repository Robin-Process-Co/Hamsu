import { randomUUID } from "crypto";
import type { PoolClient } from "pg";
import { query, withTransaction } from "../infra/db";
import { DELIVERY_LOCALE, renderTemplate } from "../delivery/templates";
import type { SyncAlert } from "./contract";

/** One reminder while the disruption continues (D-178). */
export const REMINDER_AFTER_MINUTES = 60;

/**
 * Minutes after the critical observation at which an unacknowledged critical alert is sent again
 * (OD-114: staged, around the clock; it promises no human answer). One stage per interval of the
 * first step, so a late consumer never sends several at once.
 */
export const ESCALATE_AFTER_MINUTES = [15, 30, 60];
/** The reminder and a stage carry the same text: neither follows the other sooner than this. */
const SAME_TEXT_GAP_MINUTES = 15;

export type ApplyResult = "notified" | "duplicate" | "superseded";

/** Delivery TTL (Decision D-094). */
export const DELIVERY_TTL_HOURS = 24;

/** A recovery goes to those the incident addressed and is never cancelled by it. */
export const RECOVERY_EVENTS = ["config.sync_recovered", "identity.malware_scan_recovered"];

const PUBLICATION = "opportunity.publication";
const ACTIVATION = "competition.activation";
/** The approved 900-second notice that names competition-service and claims no stop. */
export const UNRESTRICTED_TEMPLATE = "config.sync_blocked.unrestricted";

/**
 * The approved text that is true for a critical event, or none. Only the publisher's list of
 * refused operations decides: without a usable list the restriction is unknown and nothing
 * claims a stop or its absence.
 */
function criticalTemplate(service: string, operations: string[] | null, unclear: boolean): string | null {
  // Never claims a restriction it cannot confirm.
  if (unclear || !operations) return "config.sync_blocked.unknown";
  if (!operations.length) return service === "competition-service" ? UNRESTRICTED_TEMPLATE : null;
  if (operations.length === 2) return "config.sync_blocked";
  return operations[0] === PUBLICATION ? "config.sync_blocked.publication" : "config.sync_blocked.activation";
}

/** Operational recipients are added only for a confirmed restriction; otherwise the technical route. */
const criticalRoute = (operations: string[] | null, unclear: boolean) =>
  !unclear && operations?.length ? "config.sync_blocked" : "config.sync_stale";

const SERVICE_NAMES: Record<string, string> = {
  "opportunity-service": "فرصت‌ها",
  "competition-service": "رقابت‌ها",
};

/** Persian calendar, Asia/Tehran. Stored instants stay UTC. */
export const tehranTime = new Intl.DateTimeFormat("fa-IR", {
  timeZone: "Asia/Tehran", dateStyle: "short", timeStyle: "short",
});

type IncidentRow = { stale_at: Date | null; blocked_at: Date | null; recovered_at: Date | null };

/**
 * Applies one alert event in one transaction: inbox marker, incident state and the
 * notification records. Events are ordered by their content, never by arrival: a recovery
 * closes only the incident it names, and nothing reopens a closed incident.
 */
export async function applySyncAlert(alert: SyncAlert): Promise<ApplyResult> {
  return withTransaction(async (db) => {
    const fresh = await query(
      "INSERT INTO event_inbox (event_id, event_type) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING event_id",
      [alert.eventId, alert.eventType], db,
    );
    if (!fresh.length) return "duplicate";

    await db.query(
      `INSERT INTO incident (incident_id, kind, affected_service, started_at, applied_version_no, applied_config_version_id)
       VALUES ($1, 'config_sync', $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
      [alert.incidentId, alert.affectedService, alert.incidentStartedAt, alert.appliedVersionNo, alert.appliedConfigVersionId],
    );
    const incident = (await query<IncidentRow>(
      "SELECT stale_at, blocked_at, recovered_at FROM incident WHERE incident_id = $1 FOR UPDATE",
      [alert.incidentId], db,
    ))[0];

    const column = { "config.sync_stale": "stale_at", "config.sync_blocked": "blocked_at", "config.sync_recovered": "recovered_at" }[alert.eventType] as keyof IncidentRow;
    if (incident[column]) return "duplicate";
    const superseded =
      (alert.eventType !== "config.sync_recovered" && incident.recovered_at !== null)
      || (alert.eventType === "config.sync_stale" && incident.blocked_at !== null);

    await db.query(
      `UPDATE incident SET ${column} = $2, failure_started_at = COALESCE(failure_started_at, $3), updated_at = clock_timestamp(),
              restricted_operations = COALESCE($4, restricted_operations),
              restriction_unclear = restriction_unclear OR $5${
          // Becoming critical needs an acknowledgement of its own.
          column === "blocked_at" ? ", acknowledged_at = NULL, acknowledged_by = NULL" : ""}
        WHERE incident_id = $1`,
      [alert.incidentId, alert.recoveredAt ?? alert.observedAt, alert.failureStartedAt,
        alert.eventType === "config.sync_blocked" ? alert.restrictedOperations : null,
        alert.eventType === "config.sync_blocked" && alert.restrictionUnclear],
    );
    if (superseded) return "superseded";

    await createNotifications(db, {
      eventType: alert.eventType,
      routeEventType: alert.eventType === "config.sync_blocked"
        ? criticalRoute(alert.restrictedOperations, alert.restrictionUnclear) : alert.eventType,
      incidentId: alert.incidentId,
      dedupeKey: alert.dedupeKey,
      messageClass: alert.eventType === "config.sync_recovered" ? "non_critical" : "critical",
      affectedService: alert.affectedService,
      restrictedOperations: alert.restrictedOperations,
      restrictionUnclear: alert.restrictionUnclear,
      ...(alert.eventType === "config.sync_recovered"
        ? { recoveredAt: alert.recoveredAt ?? alert.observedAt }
        : { startedAt: alert.failureStartedAt ?? alert.incidentStartedAt }),
      versionNo: alert.appliedVersionNo,
      eventId: alert.eventId,
    });
    if (alert.eventType === "config.sync_recovered") await cancelObsoleteAlerts(db);
    return "notified";
  });
}

type Recipient = { contact_id: string; verified: boolean; route: string };

type Notice = {
  eventType: string;
  /** The alert whose routes name the recipients; a reminder has no routes of its own. */
  routeEventType: string;
  incidentId: string;
  dedupeKey: string;
  messageClass: "critical" | "non_critical";
  affectedService: string;
  restrictedOperations?: string[] | null;
  restrictionUnclear?: boolean;
  /** Start of the outage; for a recovery notice, `recoveredAt` is set instead. */
  startedAt?: Date;
  recoveredAt?: Date;
  versionNo: number;
  eventId: string | null;
  /** The text of the event, where it is not named by the event itself. */
  templateKey?: string;
};

/** One record per channel and recipient: Admin in-app, SMS and email. */
export async function createNotifications(db: PoolClient, notice: Notice): Promise<void> {
  const variables: Record<string, string> = {
    service_name: SERVICE_NAMES[notice.affectedService] ?? notice.affectedService,
    ...(notice.startedAt ? { started_at: tehranTime.format(notice.startedAt) } : {}),
    ...(notice.recoveredAt ? { recovered_at: tehranTime.format(notice.recoveredAt) } : {}),
    version_no: new Intl.NumberFormat("fa-IR").format(notice.versionNo),
  };

  const insert = async (
    channel: "in_app" | "email" | "sms",
    recipientKind: "admin_feed" | "operational_contact" | "none",
    contactId: string | null,
    status: "pending" | "delivered" | "failed",
    failureCode: string | null,
    route = notice.routeEventType,
  ) => {
    const templateKey = notice.eventType === "config.sync_blocked"
      ? criticalTemplate(notice.affectedService, notice.restrictedOperations ?? null, notice.restrictionUnclear ?? false)
      : notice.templateKey ?? notice.eventType;
    const message = templateKey ? await renderTemplate(db, templateKey, channel, variables) : null;
    // Without an approved, accurate text nothing is sent; the record says why.
    const refused = !message && status !== "failed";
    await db.query(
      `INSERT INTO notification_record
         (notification_id, class, event_type, dedupe_key, incident_id, recipient_kind, contact_id, channel, locale,
          template_version, subject, body, status, failure_code, expires_at, correlation_event_id, route_event_type, template_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
               clock_timestamp() + make_interval(hours => $15), $16, $17, $18)
       ON CONFLICT DO NOTHING`,
      [randomUUID(), notice.messageClass, notice.eventType, notice.dedupeKey, notice.incidentId, recipientKind, contactId,
        channel, message?.locale ?? DELIVERY_LOCALE, message?.version ?? 0, message?.subject ?? null, message?.body ?? "",
        refused ? "failed" : status, refused ? (templateKey ? "TEMPLATE_NOT_APPROVED" : "NO_APPROVED_TEXT") : failureCode, DELIVERY_TTL_HOURS,
        notice.eventId, route, templateKey],
    );
  };

  await insert("in_app", "admin_feed", null, "delivered", null);

  for (const channel of ["sms", "email"] as const) {
    const verifiedColumn = channel === "sms" ? "phone_verified_at" : "email_verified_at";
    const cipherColumn = channel === "sms" ? "phone_cipher" : "email_cipher";
    // A recovery is for those this incident's alerts addressed, while their route still holds.
    const recovery = RECOVERY_EVENTS.includes(notice.eventType);
    const recipients = await query<Recipient>(
      `SELECT DISTINCT ON (c.contact_id) c.contact_id, c.${verifiedColumn} IS NOT NULL AS verified, r.event_type AS route
         FROM alert_route r
         JOIN recipient_group g ON g.group_id = r.group_id AND g.active
         JOIN recipient_group_member m ON m.group_id = g.group_id
         JOIN operational_contact c ON c.contact_id = m.contact_id AND c.active AND c.${cipherColumn} IS NOT NULL
        WHERE r.channel = $2 AND ${recovery
          ? `EXISTS (SELECT 1 FROM notification_record n WHERE n.incident_id = $1 AND n.contact_id = c.contact_id
                AND n.channel = r.channel AND n.route_event_type = r.event_type AND n.event_type NOT LIKE '%\\_recovered')`
          : "r.event_type = $1"}
        ORDER BY c.contact_id, r.event_type`,
      [recovery ? notice.incidentId : notice.routeEventType, channel], db,
    );
    // A mandatory channel without a recipient is a visible failure, never a silent skip.
    if (!recipients.length) await insert(channel, "none", null, "failed", "NO_RECIPIENT");
    for (const r of recipients) {
      await insert(channel, "operational_contact", r.contact_id, r.verified ? "pending" : "failed",
        r.verified ? null : "CONTACT_UNVERIFIED", r.route);
    }
  }
}

/**
 * The single reminder of an unresolved incident, due 60 minutes after the observation time
 * of its first alert. The due time is derived from stored data and the marker is set in the
 * same transaction, so restarts, redelivery and several instances make one reminder.
 */
export async function sendDueReminders(): Promise<number> {
  return withTransaction(async (db) => {
    const due = await query<{
      incident_id: string; affected_service: string; since: Date; blocked_at: Date | null; applied_version_no: string;
      restricted_operations: string[] | null; restriction_unclear: boolean;
    }>(
      `SELECT incident_id, affected_service, COALESCE(failure_started_at, started_at) AS since, blocked_at, applied_version_no,
              restricted_operations, restriction_unclear
         FROM incident
        WHERE kind = 'config_sync' AND recovered_at IS NULL AND reminder_sent_at IS NULL
          AND COALESCE(stale_at, blocked_at) <= clock_timestamp() - make_interval(mins => $1)
          AND (escalated_at IS NULL OR escalated_at <= clock_timestamp() - make_interval(mins => $2))
        ORDER BY started_at LIMIT 20 FOR UPDATE SKIP LOCKED`,
      [REMINDER_AFTER_MINUTES, SAME_TEXT_GAP_MINUTES], db,
    );
    for (const incident of due) {
      await db.query("UPDATE incident SET reminder_sent_at = clock_timestamp() WHERE incident_id = $1", [incident.incident_id]);
      await createNotifications(db, {
        eventType: "config.sync_reminder",
        routeEventType: criticalRoute(incident.restricted_operations, incident.restriction_unclear),
        incidentId: incident.incident_id,
        dedupeKey: `${incident.incident_id}:config.sync_reminder`,
        messageClass: "critical",
        affectedService: incident.affected_service,
        startedAt: incident.since,
        versionNo: Number(incident.applied_version_no),
        eventId: null,
      });
    }
    return due.length;
  });
}

/**
 * Sends a critical alert again, with the reminder text, while no operator has acknowledged it
 * and the incident is open. Stages are stored, so restarts and several instances send each once.
 */
export async function escalateUnacknowledged(): Promise<number> {
  return withTransaction(async (db) => {
    const due = await query<{
      incident_id: string; affected_service: string; since: Date; applied_version_no: string;
      restricted_operations: string[] | null; restriction_unclear: boolean; stage: number;
    }>(
      `SELECT incident_id, affected_service, COALESCE(failure_started_at, started_at) AS since, applied_version_no,
              restricted_operations, restriction_unclear, escalation_stage + 1 AS stage
         FROM incident
        WHERE recovered_at IS NULL AND acknowledged_at IS NULL AND blocked_at IS NOT NULL
          AND escalation_stage < cardinality($1::int[])
          AND blocked_at <= clock_timestamp() - make_interval(mins => ($1::int[])[escalation_stage + 1])
          AND (escalated_at IS NULL OR escalated_at <= clock_timestamp() - make_interval(mins => ($1::int[])[1]))
          AND (reminder_sent_at IS NULL OR reminder_sent_at <= clock_timestamp() - make_interval(mins => $2))
        ORDER BY started_at LIMIT 20 FOR UPDATE SKIP LOCKED`,
      [ESCALATE_AFTER_MINUTES, SAME_TEXT_GAP_MINUTES], db,
    );
    for (const incident of due) {
      await db.query(
        "UPDATE incident SET escalation_stage = $2, escalated_at = clock_timestamp() WHERE incident_id = $1",
        [incident.incident_id, incident.stage],
      );
      await createNotifications(db, {
        eventType: "config.sync_reminder",
        routeEventType: criticalRoute(incident.restricted_operations, incident.restriction_unclear),
        incidentId: incident.incident_id,
        dedupeKey: `${incident.incident_id}:escalation:${incident.stage}`,
        messageClass: "critical",
        affectedService: incident.affected_service,
        startedAt: incident.since,
        versionNo: Number(incident.applied_version_no),
        eventId: null,
      });
    }
    return due.length;
  });
}

/**
 * Cancels failure alerts and reminders that no provider has taken and whose incident has
 * recovered. Rows and attempts stay; the recovery notice is not touched; a message already
 * handed over, or with an unknown outcome, is never reported as cancelled.
 */
export async function cancelObsoleteAlerts(db?: PoolClient): Promise<number> {
  const rows = await query(
    `UPDATE notification_record n
        SET status = 'cancelled', failure_code = 'SUPERSEDED_BY_RECOVERY',
            cancelled_at = clock_timestamp(), updated_at = clock_timestamp()
       FROM incident i
      WHERE i.incident_id = n.incident_id AND i.recovered_at IS NOT NULL
        AND n.status = 'pending' AND n.event_type NOT LIKE '%\\_recovered'
      RETURNING n.notification_id`,
    [], db,
  );
  return rows.length;
}
