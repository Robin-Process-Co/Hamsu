import { randomUUID } from "crypto";
import type { PoolClient } from "pg";
import { query, withTransaction } from "../infra/db";
import { renderTemplate } from "../delivery/templates";
import type { SyncAlert } from "./contract";

export type ApplyResult = "notified" | "duplicate" | "superseded";

/** Delivery TTL (Decision D-094). */
export const DELIVERY_TTL_HOURS = 24;

const SERVICE_NAMES: Record<string, string> = {
  "opportunity-service": "فرصت‌ها",
  "competition-service": "رقابت‌ها",
};

/** Persian calendar, Asia/Tehran. Stored instants stay UTC. */
const tehranTime = new Intl.DateTimeFormat("fa-IR", {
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
      `UPDATE incident SET ${column} = $2, failure_started_at = COALESCE(failure_started_at, $3), updated_at = clock_timestamp()
        WHERE incident_id = $1`,
      [alert.incidentId, alert.recoveredAt ?? alert.observedAt, alert.failureStartedAt],
    );
    if (superseded) return "superseded";

    await createNotifications(db, alert);
    if (alert.eventType === "config.sync_recovered") await cancelObsoleteAlerts(db);
    return "notified";
  });
}

type Recipient = { contact_id: string; verified: boolean };

async function createNotifications(db: PoolClient, alert: SyncAlert): Promise<void> {
  const since = alert.recoveredAt ?? alert.failureStartedAt ?? alert.incidentStartedAt;
  const variables = {
    service_name: SERVICE_NAMES[alert.affectedService],
    since: tehranTime.format(since),
    version_no: new Intl.NumberFormat("fa-IR").format(alert.appliedVersionNo),
  };
  const messageClass = alert.eventType === "config.sync_recovered" ? "non_critical" : "critical";

  const insert = async (
    channel: "in_app" | "email" | "sms",
    recipientKind: "admin_feed" | "operational_contact" | "none",
    contactId: string | null,
    status: "pending" | "delivered" | "failed",
    failureCode: string | null,
  ) => {
    const message = await renderTemplate(db, alert.eventType, channel, variables);
    await db.query(
      `INSERT INTO notification_record
         (notification_id, class, event_type, dedupe_key, incident_id, recipient_kind, contact_id, channel, locale,
          template_version, subject, body, status, failure_code, expires_at, correlation_event_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
               clock_timestamp() + make_interval(hours => $15), $16)
       ON CONFLICT DO NOTHING`,
      [randomUUID(), messageClass, alert.eventType, alert.dedupeKey, alert.incidentId, recipientKind, contactId, channel,
        message.locale, message.version, message.subject, message.body, status, failureCode, DELIVERY_TTL_HOURS, alert.eventId],
    );
  };

  await insert("in_app", "admin_feed", null, "delivered", null);

  for (const channel of ["sms", "email"] as const) {
    const verifiedColumn = channel === "sms" ? "phone_verified_at" : "email_verified_at";
    const cipherColumn = channel === "sms" ? "phone_cipher" : "email_cipher";
    const recipients = await query<Recipient>(
      `SELECT DISTINCT c.contact_id, c.${verifiedColumn} IS NOT NULL AS verified
         FROM alert_route r
         JOIN recipient_group g ON g.group_id = r.group_id AND g.active
         JOIN recipient_group_member m ON m.group_id = g.group_id
         JOIN operational_contact c ON c.contact_id = m.contact_id AND c.active AND c.${cipherColumn} IS NOT NULL
        WHERE r.event_type = $1 AND r.channel = $2`,
      [alert.eventType, channel], db,
    );
    // A mandatory channel without a recipient is a visible failure, never a silent skip.
    if (!recipients.length) await insert(channel, "none", null, "failed", "NO_RECIPIENT");
    for (const r of recipients) {
      await insert(channel, "operational_contact", r.contact_id, r.verified ? "pending" : "failed",
        r.verified ? null : "CONTACT_UNVERIFIED");
    }
  }
}

/**
 * Cancels alerts not yet handed to a provider whose incident has recovered. The recovery
 * notice itself is kept. Off unless the owner approves the policy and sets the switch.
 */
export async function cancelObsoleteAlerts(db?: PoolClient): Promise<number> {
  if (process.env.ALERT_CANCEL_OBSOLETE_ENABLED !== "true") return 0;
  const rows = await query(
    `UPDATE notification_record n SET status = 'cancelled', failure_code = 'SUPERSEDED_BY_RECOVERY'
       FROM incident i
      WHERE i.incident_id = n.incident_id AND i.recovered_at IS NOT NULL
        AND n.status = 'pending' AND n.event_type <> 'config.sync_recovered'
      RETURNING n.notification_id`,
    [], db,
  );
  return rows.length;
}
