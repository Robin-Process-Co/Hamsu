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
    `TRUNCATE opportunity_state_history, opportunity_cancellation, opportunity_approval, organizer_publication_day,
              opportunity, outbox_message, scheduled_job, config_local_read_model RESTART IDENTITY CASCADE`,
  );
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
}

/** Documented defaults, supplied as published configuration. */
export const DEFAULT_CONFIG = {
  "publishing.min_start_lead_hours": 4,
  "publishing.daily_limit": 5,
  "publishing.platform_timezone": "Asia/Tehran",
  "publishing.required_approver_count": 1,
  "publishing.currency_allowlist": ["IRR", "USD"],
  "competition.rule_version": "rules-1",
  "cancellation.self_cancel_penalty_points": -1,
};

const HOUR = 3_600_000;
export const inHours = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();

export const draftInput = (extra: Record<string, unknown> = {}) => ({
  title: "Base oil SN-150", mode: "auction", divisible: true, transactionCurrency: "IRR", priceUnit: "IRR/kg",
  quantityUnit: "kg", quantityCap: "100", minimumQuantity: "10", quantityStep: "5", basePrice: "1000", priceStep: "50",
  priceWeight: "70", quantityWeight: "30", startTime: inHours(5), endTime: inHours(6), ...extra,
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
