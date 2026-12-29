import { randomUUID } from "crypto";
import { query } from "../../src/infra/db";
import type { Envelope } from "../../src/infra/outbox";
import type { Actor } from "../../src/infra/identity";
import type { Job } from "../../src/infra/jobs";
import { createDraft, submitDraft } from "../../src/opportunity/drafts";

export const actor = (partyId: string = randomUUID()): Actor => ({ accountId: randomUUID(), partyId, correlationId: null });

export async function resetDb(): Promise<void> {
  // TRUNCATE is not a row delete, so the retention triggers do not block test cleanup.
  await query(
    `TRUNCATE publication_quota_restoration, publication_quota_use, opportunity_counterparty, opportunity_state_history, opportunity_cancellation, opportunity_approval, organizer_publication_day,
              document_access_log, participant_compliance, opportunity_document, document,
              opportunity, outbox_message, scheduled_job, config_local_read_model RESTART IDENTITY CASCADE`,
  );
  // The catalog is migration data and is kept. Tests that need their own entries create them.
  baseOilsCategoryId = (await query<{ category_id: string }>(
    "SELECT category_id FROM catalog_category WHERE code = 'base_oils'",
  ))[0].category_id;
}

let baseOilsCategoryId: string | null = null;
/** The seeded example category every default draft uses; set by `resetDb`. */
export const defaultCategoryId = () => baseOilsCategoryId!;

/** Returns the synchronization state to "nothing applied". */
export async function resetConfigSync(): Promise<void> {
  await query("DELETE FROM config_local_read_model");
  await query("UPDATE config_sync_state SET applied_version_no = 0, applied_config_version_id = NULL, last_synced_at = NULL, last_attempt_at = NULL, last_error = NULL, stale_alerted_at = NULL, blocked_alerted_at = NULL");
}

export async function setConfig(values: Record<string, unknown>): Promise<void> {
  for (const [key, value] of Object.entries(values)) {
    await query(
      `INSERT INTO config_local_read_model (setting_key, config_version_id, value, updated_at)
       VALUES ($1, $2, $3::jsonb, clock_timestamp())
       ON CONFLICT (setting_key) DO UPDATE SET value = EXCLUDED.value, config_version_id = EXCLUDED.config_version_id`,
      [key, randomUUID(), JSON.stringify(value)],
    );
  }
  // Supplying configuration stands for a successful synchronization (Decision D-157).
  await query("UPDATE config_sync_state SET last_synced_at = clock_timestamp(), last_error = NULL, stale_alerted_at = NULL, blocked_alerted_at = NULL");
}

/** Documented defaults, supplied as published configuration. */
/**
 * A fixed-offset zone in which it is between 01:00 and 02:00 now. Test schedules are stated from the
 * current time, so in this zone they stay inside one calendar day whenever the tests run; operating
 * hours have their own tests with fixed dates.
 */
const offsetToOneOClock = (((1 - new Date().getUTCHours()) % 24) + 24 + 12) % 24 - 12;
export const TEST_ZONE = offsetToOneOClock === 0 ? "Etc/GMT" : `Etc/GMT${offsetToOneOClock > 0 ? "-" : "+"}${Math.abs(offsetToOneOClock)}`;
const allDay = { open: "00:00", close: "23:59" };
export const ALL_WEEK = { saturday: allDay, sunday: allDay, monday: allDay, tuesday: allDay, wednesday: allDay, thursday: allDay, friday: allDay };

export const DEFAULT_CONFIG = {
  "publishing.min_start_lead_hours": 4,
  "publishing.daily_limit": 5,
  "publishing.platform_timezone": TEST_ZONE,
  "competition.operating_hours_weekly": ALL_WEEK,
  "publishing.required_approver_count": 1,
  "publishing.currency_allowlist": ["IRR", "USD"],
  "competition.rule_version": "competition-v1",
  "cancellation.self_cancel_penalty_points": -1,
  "documents.max_file_bytes": 10 * 1024 * 1024,
  "documents.max_total_bytes": 50 * 1024 * 1024,
  "documents.max_participant_total_bytes": 50 * 1024 * 1024,
  "documents.download_url_ttl_seconds": 300,
  // A wide range so that schedule tests can use short competitions; the D-158 values (240 and
  // 1440) are exercised by their own test.
  "policy.min_duration_minutes": 30,
  "policy.max_duration_minutes": 1440,
  "fees.tariff_model": "fixed",
  "fees.fixed_percent": "1.0",
  "allocation.response_deadline_hours": "24",
  "allocation.signature_deadline_hours": "24",
};

const HOUR = 3_600_000;
export const inHours = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();

export const draftInput = (extra: Record<string, unknown> = {}) => ({
  title: "Base oil SN-150", mode: "auction", divisible: true, transactionCurrency: "IRR", priceUnit: "IRR/kg",
  quantityUnit: "kg", quantityCap: "100", minimumQuantity: "10", quantityStep: "5", basePrice: "1000", priceStep: "50",
  priceWeight: "70", quantityWeight: "30", startTime: inHours(5), endTime: inHours(6),
  categoryId: baseOilsCategoryId, ...extra,
});

export async function pendingOpportunity(organizer: Actor, extra: Record<string, unknown> = {}): Promise<string> {
  const draft = await createDraft(organizer, draftInput(extra));
  await submitDraft(organizer, draft.opportunityId, draft.rowVersion);
  return draft.opportunityId;
}

export async function state(id: string): Promise<string> {
  return (await query<{ state: string }>("SELECT state FROM opportunity WHERE opportunity_id = $1", [id]))[0].state;
}

export async function count(sql: string, params: unknown[] = []): Promise<number> {
  return Number((await query<{ n: string }>(`SELECT count(*)::text AS n FROM ${sql}`, params))[0].n);
}

export async function events(type: string, aggregateId?: string): Promise<Array<Record<string, unknown>>> {
  const rows = await query<{ payload: Record<string, unknown> }>(
    "SELECT payload FROM outbox_message WHERE event_type = $1 AND ($2::uuid IS NULL OR aggregate_id = $2) ORDER BY created_at",
    [type, aggregateId ?? null],
  );
  return rows.map((r) => r.payload);
}

export async function lease(jobType: string, aggregateId: string, workerId = "w1"): Promise<Job> {
  const rows = await query<{ job_id: string; payload: Record<string, unknown>; run_at: Date; attempt_count: number }>(
    `UPDATE scheduled_job
        SET status = 'leased', lease_owner = $3, lease_expires_at = clock_timestamp() + interval '60 seconds'
      WHERE job_id = (SELECT job_id FROM scheduled_job WHERE job_type = $1 AND aggregate_id = $2 AND status = 'pending' LIMIT 1)
      RETURNING job_id, payload, run_at, attempt_count`,
    [jobType, aggregateId, workerId],
  );
  if (!rows[0]) throw new Error(`no pending ${jobType} job`);
  return { jobId: rows[0].job_id, jobType, aggregateId, payload: rows[0].payload ?? {}, runAt: rows[0].run_at, attemptCount: rows[0].attempt_count };
}

export const envelope = (type: string, payload: Record<string, unknown>): Envelope => ({
  event_id: randomUUID(), event_type: type, timestamp: new Date().toISOString(),
  aggregate_id: String(payload.opportunity_id), actor_id: "system", anonymous_alias: null, correlation_id: null,
  schema_version: 1, payload,
});

/** Moves the schedule into the past, as time passing would; used instead of sleeping. */
export async function shiftSchedule(id: string, startOffsetMs: number, endOffsetMs: number): Promise<void> {
  await query(
    `UPDATE opportunity SET start_time = clock_timestamp() + make_interval(secs => $2::numeric / 1000),
                            end_time = clock_timestamp() + make_interval(secs => $3::numeric / 1000)
      WHERE opportunity_id = $1`,
    [id, startOffsetMs, endOffsetMs],
  );
}

/** Test-only: rewrites a locked schedule so an end can be exercised without waiting. */
export async function forceEndNow(id: string): Promise<void> {
  await query("ALTER TABLE opportunity DISABLE TRIGGER opportunity_guard_trg");
  try {
    await query(
      `UPDATE opportunity SET start_time = clock_timestamp() - interval '2 hours', end_time = clock_timestamp() - interval '1 second'
        WHERE opportunity_id = $1`,
      [id],
    );
  } finally {
    await query("ALTER TABLE opportunity ENABLE TRIGGER opportunity_guard_trg");
  }
}

export const OPERATOR = { id: "operator-1", correlationId: null };
/** Decision D-150: a template version is published by someone other than its authors. */
export const PUBLISHER = { id: "operator-2", correlationId: null };

/** A category of its own with a published template, so a test never edits the seeded examples. */
export async function testCategory(template: Record<string, unknown> = {}) {
  const { createCategory, publishTemplate, saveTemplateDraft } = await import("../../src/catalog/catalog");
  const category = await createCategory(OPERATOR, { code: `t_${randomUUID().slice(0, 12).replace(/-/g, "")}`, labelFa: "دستهٔ آزمون", labelEn: "Test category" });
  const draft = await saveTemplateDraft(OPERATOR, category.categoryId, template);
  return { ...category, template: await publishTemplate(PUBLISHER, category.categoryId, { rowVersion: draft.rowVersion }) };
}

/** Replaces the category's template with a new published version. */
export async function republish(categoryId: string, template: Record<string, unknown>) {
  const { publishTemplate, saveTemplateDraft } = await import("../../src/catalog/catalog");
  const draft = await saveTemplateDraft(OPERATOR, categoryId, template);
  return publishTemplate(PUBLISHER, categoryId, { rowVersion: draft.rowVersion });
}

export const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n", "latin1");
export const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);

/** In-memory stand-in for the private object store. */
export function memoryStorage() {
  const objects = new Map<string, Buffer>();
  return {
    objects,
    put: async (key: string, bytes: Buffer) => { objects.set(key, Buffer.from(bytes)); },
    get: async (key: string) => {
      const found = objects.get(key);
      if (!found) throw new Error("missing object");
      return found;
    },
  };
}

/** Runs the scan job of one attached document with the scanner currently installed. */
export async function scanDocument(opportunityDocumentId: string): Promise<string> {
  const { runDocumentScan, SCAN_JOB } = await import("../../src/documents/documents");
  const id = (await query<{ document_id: string }>(
    "SELECT document_id FROM opportunity_document WHERE opportunity_document_id = $1", [opportunityDocumentId],
  ))[0].document_id;
  await query("UPDATE scheduled_job SET status = 'pending', lease_owner = NULL, lease_expires_at = NULL WHERE job_type = $1 AND aggregate_id = $2 AND status = 'leased'", [SCAN_JOB, id]);
  await runDocumentScan(await lease(SCAN_JOB, id), "w1").catch(() => undefined);
  return (await query<{ scan_status: string }>("SELECT scan_status FROM document WHERE document_id = $1", [id]))[0].scan_status;
}
