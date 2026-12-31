/**
 * Alerts of the malware scanner (OD-120), sent by identity-service: one notice when an incident
 * opens (and one if its cause changes), one reminder after 60 minutes while it is open, and one
 * recovery. No file name, account or address is in them.
 */
import { query, withTransaction } from "../infra/db";
import { ContractViolation } from "./contract";
import { cancelObsoleteAlerts, createNotifications, REMINDER_AFTER_MINUTES } from "./incidents";

export const SCANNER_QUEUE = "notification.malware-scan";
export const SCANNER_DISRUPTED = "identity.malware_scan_disrupted";
export const SCANNER_RECOVERED = "identity.malware_scan_recovered";
export const SCANNER_EVENTS = [SCANNER_DISRUPTED, SCANNER_RECOVERED];
const CAUSES = ["unreachable", "outdated"] as const;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ScannerAlert = {
  eventId: string;
  eventType: string;
  incidentId: string;
  cause: (typeof CAUSES)[number] | null;
  affectedService: string;
  startedAt: Date;
  observedAt: Date;
  recoveredAt: Date | null;
  pendingFiles: number;
  /** True when the count may leave files out; a sender that does not say so counts identity files only. */
  pendingFilesPartial: boolean;
};

function fail(field: string): never {
  throw new ContractViolation(`Invalid scanner alert: ${field}`);
}
const time = (value: unknown, field: string): Date => {
  const date = typeof value === "string" ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : fail(field);
};
const text = (value: unknown, field: string): string =>
  typeof value === "string" && value.length > 0 && value.length <= 200 ? value : fail(field);

export function parseScannerAlert(envelope: unknown): ScannerAlert {
  const e = (envelope ?? {}) as Record<string, unknown>;
  const p = (e.payload ?? {}) as Record<string, unknown>;
  const eventType = e.event_type as string;
  if (!SCANNER_EVENTS.includes(eventType)) fail("event_type");
  if (e.schema_version !== 1) fail("schema_version");
  if (typeof e.event_id !== "string" || !UUID_RE.test(e.event_id)) fail("event_id");
  const recovery = eventType === SCANNER_RECOVERED;
  const cause = recovery ? null : (CAUSES.find((c) => c === p.cause) ?? fail("cause"));
  if (!Number.isInteger(p.pending_files) || (p.pending_files as number) < 0) fail("pending_files");
  const partial = p.pending_files_partial ?? true;
  if (typeof partial !== "boolean") fail("pending_files_partial");
  const startedAt = time(p.incident_started_at, "incident_started_at");
  return {
    eventId: e.event_id as string,
    eventType,
    // Prefixed, so it can never meet an incident of another kind.
    incidentId: `malware-scan:${text(p.incident_id, "incident_id")}`,
    cause,
    affectedService: text(p.affected_service, "affected_service"),
    startedAt,
    observedAt: recovery ? startedAt : time(p.observed_at, "observed_at"),
    recoveredAt: recovery ? time(p.recovered_at, "recovered_at") : null,
    pendingFiles: p.pending_files as number,
    pendingFilesPartial: partial as boolean,
  };
}

/** Events are ordered by their content: nothing reopens a recovered incident. */
export async function applyScannerAlert(alert: ScannerAlert): Promise<"notified" | "duplicate" | "superseded"> {
  return withTransaction(async (db) => {
    const fresh = await query(
      "INSERT INTO event_inbox (event_id, event_type) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING event_id",
      [alert.eventId, alert.eventType], db,
    );
    if (!fresh.length) return "duplicate";
    await db.query(
      `INSERT INTO incident (incident_id, kind, affected_service, started_at, applied_version_no)
       VALUES ($1, 'malware_scan', $2, $3, 0) ON CONFLICT DO NOTHING`,
      [alert.incidentId, alert.affectedService, alert.startedAt],
    );
    const incident = (await query<{ cause: string | null; recovered_at: Date | null; stale_at: Date | null }>(
      "SELECT cause, recovered_at, stale_at FROM incident WHERE incident_id = $1 FOR UPDATE", [alert.incidentId], db,
    ))[0];
    if (incident.recovered_at) return "superseded";
    if (!alert.recoveredAt && incident.cause === alert.cause) {
      // Nothing new to tell; the number of waiting files is still the latest.
      await db.query("UPDATE incident SET pending_files = $2, pending_files_partial = $3, updated_at = clock_timestamp() WHERE incident_id = $1",
        [alert.incidentId, alert.pendingFiles, alert.pendingFilesPartial]);
      return "duplicate";
    }
    await db.query(
      `UPDATE incident SET cause = COALESCE($2, cause), pending_files = $3, recovered_at = $4,
              stale_at = COALESCE(stale_at, $5), pending_files_partial = $6, updated_at = clock_timestamp() WHERE incident_id = $1`,
      [alert.incidentId, alert.cause, alert.pendingFiles, alert.recoveredAt, alert.observedAt, alert.pendingFilesPartial],
    );
    // A recovery that overtook its disruption: nobody was told of it, and the late event is superseded.
    if (alert.recoveredAt && !incident.stale_at) return "superseded";
    await createNotifications(db, {
      eventType: alert.eventType,
      templateKey: alert.recoveredAt ? SCANNER_RECOVERED : `${SCANNER_DISRUPTED}.${alert.cause}`,
      routeEventType: SCANNER_DISRUPTED,
      incidentId: alert.incidentId,
      dedupeKey: `${alert.incidentId}:${alert.eventType}:${alert.cause ?? ""}`,
      messageClass: alert.recoveredAt ? "non_critical" : "critical",
      affectedService: alert.affectedService,
      ...(alert.recoveredAt ? { recoveredAt: alert.recoveredAt } : { startedAt: alert.startedAt }),
      versionNo: 0,
      eventId: alert.eventId,
    });
    if (alert.recoveredAt) await cancelObsoleteAlerts(db);
    return "notified";
  });
}

/** The single reminder of an open scanner incident, with the text of its current cause. */
export async function sendScannerReminders(): Promise<number> {
  return withTransaction(async (db) => {
    const due = await query<{ incident_id: string; affected_service: string; started_at: Date; cause: string }>(
      `SELECT incident_id, affected_service, started_at, cause FROM incident
        WHERE kind = 'malware_scan' AND recovered_at IS NULL AND reminder_sent_at IS NULL
          AND stale_at <= clock_timestamp() - make_interval(mins => $1)
        ORDER BY started_at LIMIT 20 FOR UPDATE SKIP LOCKED`,
      [REMINDER_AFTER_MINUTES], db,
    );
    for (const incident of due) {
      await db.query("UPDATE incident SET reminder_sent_at = clock_timestamp() WHERE incident_id = $1", [incident.incident_id]);
      await createNotifications(db, {
        eventType: "identity.malware_scan_reminder",
        templateKey: `${SCANNER_DISRUPTED}.${incident.cause}`,
        routeEventType: SCANNER_DISRUPTED,
        incidentId: incident.incident_id,
        dedupeKey: `${incident.incident_id}:reminder`,
        messageClass: "critical",
        affectedService: incident.affected_service,
        startedAt: incident.started_at,
        versionNo: 0,
        eventId: null,
      });
    }
    return due.length;
  });
}
