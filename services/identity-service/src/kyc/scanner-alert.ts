import { randomUUID } from "crypto";
import { Injectable, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { logInfo, scannerReport, scannerSettings, type ScannerReport } from "@hamsu/shared";
import type { PoolClient } from "pg";
import { withTransaction } from "../db";
import { startEventWorker } from "../outbox/event-worker";
import { marketScanState, type MarketScanState } from "./market-scan-state";

const SERVICE = "identity-service";

/** Facts that notification-service turns into the owner's alerts and its reminder (D-343). */
export const SCANNER_ALERT_EVENTS = ["identity.malware_scan_disrupted", "identity.malware_scan_recovered"] as const;
type AlertEvent = (typeof SCANNER_ALERT_EVENTS)[number];
type Cause = "unreachable" | "outdated";
export type ScannerCondition = ScannerReport["condition"];
/** One failed check may be a restart of the scanner. */
const FAILED_CHECKS = 2;

/** Off unless the switch is exactly "true". While it is off nothing is checked and nothing is recorded. */
const enabled = () => process.env.MALWARE_SCAN_ALERTS_ENABLED === "true";

/**
 * In the transaction of the incident itself. Ids, times and a count only: no file, case or account. The count covers the files
 * of both services; it is marked as partial when that of the marketplace is not known.
 */
async function record(
  client: PoolClient, type: AlertEvent, incidentId: string, market: MarketScanState | null, facts: Record<string, unknown>,
): Promise<void> {
  const { rows: [{ files }] } = await client.query<{ files: number }>(
    `SELECT count(*)::int AS files FROM verification_document WHERE scan_status IN ('pending', 'failed') AND sha256 IS NOT NULL`);
  const payload = {
    incident_id: incidentId, dedupe_key: [incidentId, type, facts.cause].filter(Boolean).join(":"), affected_service: SERVICE, ...facts,
    pending_files: files + (market?.waiting ?? 0), pending_files_partial: market === null,
  };
  await client.query(
    `INSERT INTO outbox_message (outbox_id, event_id, aggregate_id, event_type, schema_version, payload, headers, status, created_at)
     VALUES ($1,$2,$3,$4,1,$5::jsonb,$6::jsonb,'pending',clock_timestamp())`,
    [randomUUID(), randomUUID(), incidentId, type, JSON.stringify(payload), JSON.stringify({ actor_id: "system" })]);
}

type Incident = { id: string; cause: Cause; started_at: Date; ready_since: Date | null };
type Told = "disrupted" | "recovered" | null;

/** One check at a time, also across instances, with the incident that is open. */
const withIncident = (work: (client: PoolClient, open: Incident | undefined) => Promise<Told>) => withTransaction(async (client) => {
  await client.query(`SELECT pg_advisory_xact_lock(hashtext('malware_scan_incident'))`);
  const { rows } = await client.query<Incident>(
    `SELECT malware_scan_incident_id AS id, cause, started_at, ready_since FROM malware_scan_incident WHERE recovered_at IS NULL`);
  return work(client, rows[0]);
});

/** Follows the scanner from check to check. A scanner that is not configured is no incident: the monitoring page says so. */
export class ScannerWatch {
  private failing: { since: Date; cause: Cause; checks: number; sameCause: number } | null = null;

  /** `readMarket` gives the state of the marketplace files, or null while it is unknown. */
  constructor(private readonly readMarket: () => Promise<MarketScanState | null> = marketScanState) {}

  async observe(condition: ScannerCondition): Promise<Told> {
    // Read before the transaction, which must wait for no other service.
    const market = condition === "not_configured" ? null : await this.readMarket();
    if (condition === "ready" || condition === "not_configured") {
      this.failing = null;
      return condition === "ready" ? withIncident((client, open) => recovery(client, open, market)) : null;
    }
    const before = this.failing;
    const failing = this.failing = {
      since: before?.since ?? new Date(), cause: condition, checks: (before?.checks ?? 0) + 1,
      sameCause: before?.cause === condition ? before.sameCause + 1 : 1,
    };
    return withIncident(async (client, open) => {
      if (open) await client.query(`UPDATE malware_scan_incident SET ready_since = NULL WHERE malware_scan_incident_id = $1`, [open.id]);
      if (open ? open.cause === condition || failing.sameCause < FAILED_CHECKS : failing.checks < FAILED_CHECKS) return null;
      const { rows: [incident] } = open
        ? await client.query<Incident>(
          `UPDATE malware_scan_incident SET cause = $2 WHERE malware_scan_incident_id = $1 RETURNING malware_scan_incident_id AS id, started_at`, [open.id, condition])
        : await client.query<Incident>(
          `INSERT INTO malware_scan_incident (cause, started_at) VALUES ($1, $2) RETURNING malware_scan_incident_id AS id, started_at`, [condition, failing.since]);
      await record(client, "identity.malware_scan_disrupted", incident.id, market, {
        cause: condition, incident_started_at: incident.started_at.toISOString(), observed_at: new Date().toISOString(),
      });
      return "disrupted";
    });
  }
}

/**
 * The incident is over when the scanner answers with current signatures and both queues really move: in each, a waiting file
 * got its own verdict since then, or none waits. While the marketplace cannot be asked it stays open. It releases no file
 * (D-343 item 5).
 */
async function recovery(client: PoolClient, open: Incident | undefined, market: MarketScanState | null): Promise<Told> {
  if (!open) return null;
  if (!open.ready_since) {
    await client.query(`UPDATE malware_scan_incident SET ready_since = clock_timestamp() WHERE malware_scan_incident_id = $1`, [open.id]);
    // A file that failed meanwhile would wait up to an hour for its next attempt. One that is being scanned now is left alone.
    await client.query(
      `UPDATE verification_document SET scan_after = NOW() WHERE verification_document_id IN (
         SELECT verification_document_id FROM verification_document WHERE scan_status = 'failed' AND scan_after > NOW() FOR UPDATE SKIP LOCKED)`);
  }
  const marketMoves = market !== null
    && (market.waiting === 0 || (open.ready_since !== null && market.lastVerdictAt !== null && market.lastVerdictAt > open.ready_since));
  if (!marketMoves) return null;
  const { rows: [incident] } = await client.query<{ started_at: Date; recovered_at: Date }>(
    `UPDATE malware_scan_incident SET recovered_at = clock_timestamp() WHERE malware_scan_incident_id = $1 AND (
       NOT EXISTS (SELECT 1 FROM verification_document WHERE scan_status IN ('pending', 'failed') AND sha256 IS NOT NULL)
       OR EXISTS (SELECT 1 FROM verification_document WHERE scan_status IN ('clean', 'infected') AND sha256 IS NOT NULL AND scanned_at >= ready_since))
     RETURNING started_at, recovered_at`, [open.id]);
  if (!incident) return null;
  await record(client, "identity.malware_scan_recovered", open.id, market, {
    incident_started_at: incident.started_at.toISOString(), recovered_at: incident.recovered_at.toISOString(),
  });
  return "recovered";
}

/** Asks the scanner every minute and sends what is recorded, only while the switch is on. */
@Injectable()
export class ScannerAlertWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private stop: (() => Promise<void>) | null = null;

  onApplicationBootstrap(): void {
    logInfo(SERVICE, "malware_scan_alerts", { enabled: enabled() });
    if (!enabled()) return;
    const watch = new ScannerWatch();
    this.stop = startEventWorker({
      eventType: [...SCANNER_ALERT_EVENTS],
      events: true,
      failureEvent: "malware_scan_alert_failed",
      check: async () => {
        const told = await watch.observe((await scannerReport(scannerSettings())).condition);
        if (told) logInfo(SERVICE, "malware_scan_incident", { state: told });
      },
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.stop?.();
    this.stop = null;
  }
}
