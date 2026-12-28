import { knownRuleVersion } from "@hamsu/shared";
import { inheritDocuments } from "../documents/documents";
import { randomUUID } from "crypto";
import type { PoolClient } from "pg";
import { fromNumeric, parseDecimal } from "../domain/decimal";
import type { EventHandler } from "../infra/amqp";
import { CONFIG_KEYS, readConfig, requireConfig } from "../infra/config";
import { requireSynchronizedConfig } from "../infra/config-sync";
import { query, withTransaction } from "../infra/db";
import { badRequest, conflict, DomainError, notFound, unavailable } from "../infra/errors";
import type { Actor } from "../infra/identity";
import { cancelPendingJobs, finishJob, scheduleJob, type Job } from "../infra/jobs";
import { enqueueEvent } from "../infra/outbox";
import { currentFeeConditions, feeConditionColumns } from "./fee-conditions";
import { ownerView, parameterPayload, SELECT_COLUMNS, type OpportunityRow } from "./model";
import { decideQuotaRestoration, recordQuotaRestoration, type CancellationCause, type QuotaRestoration } from "./publication-quota";
import {
  ACTIVATE_JOB, announcePublished, dbNow, END_JOB, loadOpportunity, recordHistory, transition, type TransitionActor,
} from "./store";

const SYSTEM: TransitionActor = { type: "system", id: null };

/** History reason of a start the platform refused because no fee conditions were bound at publication (D-175). */
export const ACTIVATION_REFUSED_NO_FEE_CONDITIONS = "activation_refused:fee_conditions_not_bound";
/** TD-014: a record whose end time has passed is never activated. */
export const ACTIVATION_REFUSED_END_PASSED = "activation_refused:end_time_passed";

async function writeCancellation(
  db: PoolClient,
  row: OpportunityRow,
  by: { partyId: string | null; actorId: string },
  reason: string | null,
  penalty: { points: number; configVersionId: string } | null,
  cause: CancellationCause,
  platformFailureRecorded: boolean,
): Promise<QuotaRestoration> {
  // D-241 item 3 and TD-019: a penalty belongs to the organizer's own cancellation only.
  if (penalty !== null && cause !== "organizer") throw new Error("a penalty is recorded only for an organizer's cancellation");
  const quota = await decideQuotaRestoration(db, row.opportunity_id, cause);
  const cancellationId = randomUUID();
  await query(
    `INSERT INTO opportunity_cancellation
       (cancellation_id, opportunity_id, cancelled_by_party_id, cancelled_by_actor_id, reason, cancelled_at,
        counts_toward_self_cancel, penalty_points, config_version_id, cause, quota_restoration, platform_failure_recorded)
     VALUES ($1, $2, $3, $4, $5, clock_timestamp(), $6, $7, $8, $9, $10, $11)`,
    [
      cancellationId, row.opportunity_id, by.partyId, by.actorId, reason,
      penalty !== null, penalty?.points ?? null, penalty?.configVersionId ?? null, cause, quota, platformFailureRecorded,
    ],
    db,
  );
  if (quota === "restored") await recordQuotaRestoration(db, row.opportunity_id, cancellationId, cause);
  await cancelPendingJobs(db, ACTIVATE_JOB, row.opportunity_id);
  await cancelPendingJobs(db, END_JOB, row.opportunity_id);
  return quota;
}

/**
 * The cause of an administrator's cancellation (TD-019). The operator states none: it is
 * `platform_failure` only when the platform itself recorded on this opportunity that it could
 * not start it for a reason of its own, and `other` in every other case. Whether an operator
 * may state a quota-restoring cause is an open owner question, so the command takes no such input.
 */
const administrativeCause = (platformFailureRecorded: boolean): CancellationCause => (platformFailureRecorded ? "platform_failure" : "other");

/**
 * Whether the platform itself recorded on this opportunity that it could not start it for a
 * reason of its own. Stored with every cancellation, also the organizer's own, which stays an
 * organizer's cancellation with its penalty (D-024): what such a record changes for the
 * organizer is an open owner question (OD-075), and the stored fact lets the answer be applied
 * later without guessing.
 */
async function platformFailureRecorded(db: PoolClient, opportunityId: string): Promise<boolean> {
  const evidence = await query(
    "SELECT 1 FROM opportunity_state_history WHERE opportunity_id = $1 AND actor_type = 'system' AND reason = $2 LIMIT 1",
    [opportunityId, ACTIVATION_REFUSED_NO_FEE_CONDITIONS], db,
  );
  return evidence.length > 0;
}

/**
 * Organizer cancellation (Decision D-024).
 *
 * A Draft is cancelled freely. After publication the reason is mandatory, the configured
 * penalty (Decision D-050) is recorded with its configuration version, and the event tells
 * identity-service to count it toward the Under Review threshold (Decision D-049) and
 * notifications to inform every participant.
 */
export async function cancelByOrganizer(actor: Actor, id: string, reasonInput: unknown) {
  return withTransaction(async (db) => {
    const row = await loadOpportunity(db, id, true);
    if (!row || row.organizer_party_id !== actor.partyId) throw notFound("Opportunity not found");
    const by: TransitionActor = { type: "organizer", id: actor.accountId, correlationId: actor.correlationId };
    const reason = typeof reasonInput === "string" ? reasonInput.trim() : "";
    if (reason.length > 2000) throw badRequest("VALIDATION_FAILED", "reason is too long", { field: "reason" });

    if (row.state === "Draft") {
      const next = await transition(db, row, "Cancelled", by, reason || null, { closure_reason: "draft_discarded" });
      await writeCancellation(db, row, { partyId: actor.partyId, actorId: actor.accountId }, reason || null, null, "organizer", false);
      return ownerView(next);
    }
    if (row.state !== "Published" && row.state !== "Active") {
      throw conflict("NOT_CANCELLABLE", "The opportunity cannot be cancelled in its current state");
    }
    if (reason.length < 3) throw badRequest("REASON_REQUIRED", "A cancellation reason is required", { field: "reason" });

    const penalty = await requireConfig<unknown>(CONFIG_KEYS.selfCancelPenaltyPoints, db);
    const points = Number(penalty.value);
    if (!Number.isFinite(points)) throw unavailable("CONFIGURATION_INVALID", "The self-cancel penalty is not valid");

    const recorded = await platformFailureRecorded(db, id);
    const next = await transition(db, row, "Cancelled", by, reason, { closure_reason: "cancelled_by_organizer" });
    await writeCancellation(
      db, row, { partyId: actor.partyId, actorId: actor.accountId }, reason,
      { points, configVersionId: penalty.configVersionId }, "organizer", recorded,
    );
    await enqueueEvent(db, {
      eventType: "opportunity.cancelled",
      aggregateId: id,
      actorId: actor.accountId,
      correlationId: actor.correlationId,
      payload: {
        opportunity_id: id, organizer_party_id: row.organizer_party_id, cancelled_by: "organizer",
        previous_state: row.state, reason, counts_toward_self_cancel: true, penalty_points: points,
        penalty_config_version_id: penalty.configVersionId, cause: "organizer", quota_restoration: "not_eligible", platform_failure_recorded: recorded,
      },
    });
    return ownerView(next);
  });
}

/**
 * Administrative cancellation (Decision D-075). It never counts toward the organizer's self-cancel
 * total and carries no penalty. When the platform's own record shows a platform failure, the
 * organizer's publication quota of that day is given back, once, if that day has not ended
 * (D-241, D-253).
 */
export async function cancelByAdmin(id: string, operatorId: string, reason: string, correlationId: string | null) {
  return withTransaction(async (db) => {
    const row = await loadOpportunity(db, id, true);
    if (!row) throw notFound("Opportunity not found");
    if (row.state !== "Published" && row.state !== "Active") {
      throw conflict("NOT_CANCELLABLE", "The opportunity cannot be cancelled in its current state");
    }
    const next = await transition(
      db, row, "Cancelled", { type: "admin", id: operatorId, correlationId }, reason,
      { closure_reason: "cancelled_by_admin" },
    );
    const recorded = await platformFailureRecorded(db, id);
    const cause = administrativeCause(recorded);
    const quota = await writeCancellation(db, row, { partyId: null, actorId: `admin:${operatorId}` }, reason, null, cause, recorded);
    await enqueueEvent(db, {
      eventType: "opportunity.cancelled",
      aggregateId: id,
      actorId: `admin:${operatorId}`,
      correlationId,
      payload: {
        opportunity_id: id, organizer_party_id: row.organizer_party_id, cancelled_by: "admin",
        previous_state: row.state, reason, counts_toward_self_cancel: false, penalty_points: null,
        cause, quota_restoration: quota, platform_failure_recorded: recorded,
      },
    });
    return { opportunityId: id, state: next.state, cause, quotaRestoration: quota };
  });
}

/**
 * `Published` → `Active` at the scheduled start. Parameters lock here and the configuration
 * version then in force is bound to the opportunity (Decision D-069); later configuration
 * versions do not change it.
 */

export async function runActivation(job: Job, workerId: string): Promise<void> {
  await withTransaction(async (db) => {
    const row = await loadOpportunity(db, job.aggregateId!, true);
    if (!row || row.state !== "Published") return finishJob(db, job, workerId);
    const now = await dbNow(db);
    if (now.getTime() < row.start_time!.getTime()) throw new Error("Activation job ran before the scheduled start");
    // TD-014: the activation may come late, for example while the configuration was not synchronized.
    // At or after the end it does not happen at all: competition-service would not apply it, and an
    // opportunity made `Active` then could be neither closed nor cancelled. It stays `Published`,
    // the refusal is recorded once, and the job ends. It can still be cancelled.
    if (now.getTime() >= row.end_time!.getTime()) {
      await recordHistory(db, row.opportunity_id, row.state, row.state, SYSTEM, ACTIVATION_REFUSED_END_PASSED);
      return finishJob(db, job, workerId);
    }
    // Decision D-155 binds the fee conditions at publication. A record published before that
    // binding existed has none. It is not activated and no fee conditions are invented for it:
    // it stays `Published`, the refusal is recorded once, and the job ends (nothing here can
    // change on a retry). It stays restricted until an authorized resolution.
    if (!row.fee_conditions) {
      await recordHistory(db, row.opportunity_id, row.state, row.state, SYSTEM, ACTIVATION_REFUSED_NO_FEE_CONDITIONS);
      return finishJob(db, job, workerId);
    }
    // Decision D-157: no activation on configuration that was not confirmed recently. The job
    // stays pending and runs again after synchronization recovers.
    await requireSynchronizedConfig(db);

    const rules = await requireConfig<unknown>(CONFIG_KEYS.ruleVersion, db);
    if (!knownRuleVersion(rules.value)) throw new Error("competition.rule_version is not valid");
    const locked = { ...row, rule_version: rules.value };
    const active = await transition(db, row, "Active", SYSTEM, null, {
      rule_version: rules.value,
      bound_config_version_id: rules.configVersionId,
      parameters_locked_at: now.toISOString(),
      published_parameters: JSON.stringify(parameterPayload(locked)),
    });
    await enqueueEvent(db, {
      eventType: "opportunity.activated",
      aggregateId: row.opportunity_id,
      actorId: "system",
      payload: {
        opportunity_id: row.opportunity_id, rule_version: rules.value,
        bound_config_version_id: rules.configVersionId, activated_at: now.toISOString(),
      },
    });
    await scheduleJob(db, { jobType: END_JOB, aggregateId: row.opportunity_id, runAt: active.end_time! });
    await finishJob(db, job, workerId);
  });
}

/** `Active` → `Ended` at the scheduled end. No extension can delay it (Decision D-025). */
export async function runEnd(job: Job, workerId: string): Promise<void> {
  await withTransaction(async (db) => {
    const row = await loadOpportunity(db, job.aggregateId!, true);
    if (row && row.state === "Active") {
      const now = await dbNow(db);
      if (now.getTime() < row.end_time!.getTime()) throw new Error("End job ran before the scheduled end");
      await transition(db, row, "Ended", SYSTEM, null);
    }
    await finishJob(db, job, workerId);
  });
}

/**
 * Competition outcomes can arrive before this service's own end job has run. The end is
 * applied first so the documented transition order is kept.
 */
async function endedRow(db: PoolClient, opportunityId: string): Promise<OpportunityRow | null> {
  let row = await loadOpportunity(db, opportunityId, true);
  if (!row) return null;
  if (row.state === "Published") throw new Error("Outcome arrived before activation; retry");
  if (row.state === "Active") {
    const now = await dbNow(db);
    if (now.getTime() < row.end_time!.getTime()) throw new Error("Outcome arrived before the scheduled end");
    row = await transition(db, row, "Ended", SYSTEM, null);
    await cancelPendingJobs(db, END_JOB, opportunityId);
  }
  return row;
}

const idOf = (payload: Record<string, unknown>): string => {
  if (typeof payload.opportunity_id !== "string") throw new Error("Event has no opportunity_id");
  return payload.opportunity_id;
};

export const onAllocationStarted: EventHandler = async (envelope) => {
  await withTransaction(async (db) => {
    const row = await endedRow(db, idOf(envelope.payload));
    if (row?.state === "Ended") await transition(db, row, "Allocating", SYSTEM, null);
  });
};

export const onClosedNoWinner: EventHandler = async (envelope) => {
  await withTransaction(async (db) => {
    const row = await endedRow(db, idOf(envelope.payload));
    if (row?.state === "Ended" || row?.state === "Allocating") {
      const reason = String(envelope.payload.reason ?? "no_winner").slice(0, 200);
      await transition(db, row, "Closed, no winner", SYSTEM, reason, { closure_reason: reason });
    }
  });
};

export const onClosedAllocated: EventHandler = async (envelope) => {
  await withTransaction(async (db) => {
    let row = await endedRow(db, idOf(envelope.payload));
    if (row?.state === "Ended") row = await transition(db, row, "Allocating", SYSTEM, null);
    // Decision D-006: every selected allocation is finalized; fee collection is not a guard.
    if (row?.state === "Allocating") await transition(db, row, "Closed, allocated", SYSTEM, null);
  });
};

export const REMAINDER_JOB = "opportunity_remainder";

/**
 * Automatic Extension remainder (Decisions D-008–D-010): one new opportunity for the
 * remaining quantity, created directly in `Published`, never from a remainder itself and
 * never twice for one parent. It does not consume the organizer's daily quota and it is a
 * new opportunity, not an extension of the parent's competition (Decision D-025).
 *
 * It starts the published delay after creation (Decision D-158) and runs for the parent's
 * duration. As a new publication it binds the fee conditions in force when it is created
 * (Decision D-155). A remainder whose inherited minimums cannot hold for the remaining
 * quantity is not published; that is recorded on the parent's history.
 *
 * When the configuration it needs is missing or stale the request is not dropped:
 * `config_unavailable` is returned and the caller keeps a pending job that tries again.
 */
async function createRemainder(db: PoolClient, parentId: string, remaining: NonNullable<ReturnType<typeof parseDecimal>>): Promise<"done" | "config_unavailable"> {
  {
    const parent = await loadOpportunity(db, parentId, true);
    if (!parent || parent.is_remainder || !parent.automatic_extension_enabled) return "done";
    const existing = await query("SELECT 1 FROM opportunity WHERE parent_opportunity_id = $1", [parentId], db);
    if (existing.length > 0) return "done";

    const skip = async (reason: string) => {
      const noted = await query(
        "SELECT 1 FROM opportunity_state_history WHERE opportunity_id = $1 AND reason = $2",
        [parentId, reason],
        db,
      );
      if (noted.length === 0) await recordHistory(db, parentId, parent.state, parent.state, SYSTEM, reason);
      return "done" as const;
    };
    const tooSmall = [parent.qmin, parent.min_allocation_quantity, parent.min_total_allocation]
      .some((value) => fromNumeric(value)?.gt(remaining));
    if (!parent.divisible || tooSmall) return skip("remainder_not_published:inherited_minimum_exceeds_remaining_quantity");
    // D-235: a remainder off the parent's quantity grid is not published and never rounded onto it. For a
    // parent whose quantities are multiples of the step this makes the remainder one too. The check is the
    // one a parent was published under: an existing parent's rules do not change (D-246).
    if (!remaining.sub(fromNumeric(parent.qmin)!).div(fromNumeric(parent.quantity_step)!).isInteger()) {
      return skip("remainder_not_published:remaining_quantity_off_grid");
    }
    const now = await dbNow(db);
    let delayMinutes: number;
    let rules: { value: unknown };
    let fees: Awaited<ReturnType<typeof currentFeeConditions>>;
    try {
      await requireSynchronizedConfig(db);
      const delay = await readConfig<unknown>(CONFIG_KEYS.remainderStartDelayMinutes, db);
      delayMinutes = Number(delay?.value);
      if (!delay || !Number.isFinite(delayMinutes) || delayMinutes < 0) {
        throw unavailable("CONFIGURATION_UNAVAILABLE", "The remainder start delay is not published");
      }
      rules = await requireConfig<unknown>(CONFIG_KEYS.ruleVersion, db);
      if (!knownRuleVersion(rules.value)) throw unavailable("CONFIGURATION_INVALID", "The competition rule version is not valid");
      fees = await currentFeeConditions(db, now);
    } catch (err) {
      if (!(err instanceof DomainError) || err.getStatus() !== 503) throw err;
      await skip("remainder_pending:configuration_unavailable");
      return "config_unavailable";
    }

    const start = new Date(now.getTime() + Math.round(delayMinutes * 60000));
    const duration = parent.end_time!.getTime() - parent.start_time!.getTime();
    const end = new Date(start.getTime() + duration);
    const withdrawal = parent.withdrawal_deadline
      ? new Date(start.getTime() + (parent.withdrawal_deadline.getTime() - parent.start_time!.getTime()))
      : null;
    const id = randomUUID();
    const rows = await query<OpportunityRow>(
      `INSERT INTO opportunity
         (opportunity_id, organizer_party_id, created_by_account_id, state, title, competition_mode, divisible,
          transaction_currency, price_unit, quantity_unit, qcap, qmin, quantity_step, base_price, price_step,
          max_price_step, price_weight, quantity_weight, min_allocation_quantity, min_total_allocation,
          max_winner_count, full_completion_required, automatic_extension_enabled, start_time, end_time,
          withdrawal_deadline, rule_version, published_at, parent_opportunity_id, is_remainder, created_at, updated_at,
          fee_conditions, fee_config_version_id,
          category_id, product_id, template_version_id, specification_values, specification_snapshot,
          document_requirements, packaging_code, standard_reference, producer, delivery_scope, delivery_basis_code,
          delivery_country, delivery_province, delivery_city, delivery_location, delivery_start, delivery_end,
          partial_delivery_allowed, inspection_requirements, quality_certificates, goods_payment_terms)
       SELECT $1, organizer_party_id, created_by_account_id, 'Published', title, competition_mode, divisible,
              transaction_currency, price_unit, quantity_unit, $2, qmin, quantity_step, base_price, price_step,
              max_price_step, price_weight, quantity_weight, min_allocation_quantity, min_total_allocation,
              max_winner_count, full_completion_required, FALSE, $3, $4, $5, $6, $7, opportunity_id, TRUE,
              clock_timestamp(), clock_timestamp(), $9::jsonb, $10::uuid,
              -- The remainder keeps the parent's bound specification and terms unchanged (D-010, D-146).
              category_id, product_id, template_version_id, specification_values, specification_snapshot,
              document_requirements, packaging_code, standard_reference, producer, delivery_scope, delivery_basis_code,
              delivery_country, delivery_province, delivery_city, delivery_location, delivery_start, delivery_end,
              partial_delivery_allowed, inspection_requirements, quality_certificates, goods_payment_terms
         FROM opportunity WHERE opportunity_id = $8
       ON CONFLICT (parent_opportunity_id) DO NOTHING
       RETURNING ${SELECT_COLUMNS}`,
      [id, remaining.toDecimal(), start.toISOString(), end.toISOString(), withdrawal?.toISOString() ?? null,
        String(rules.value), now.toISOString(), parentId, ...Object.values(feeConditionColumns(fees))],
      db,
    );
    if (!rows[0]) return "done";
    await inheritDocuments(db, parentId, id);
    // D-010 audit: parent reference, trigger and the reason human approval was skipped.
    await recordHistory(
      db, id, null, "Published", SYSTEM,
      `automatic_extension_remainder; parent=${parentId}; human approval skipped under D-010 (option approved with the parent)`,
    );
    await announcePublished(db, rows[0], SYSTEM);
    return "done";
  }
}

function remainingQuantity(value: unknown) {
  const remaining = parseDecimal(String(value ?? ""));
  if (!remaining || !remaining.isPositive()) throw new Error("Event has no remaining_quantity");
  return remaining;
}

export const onRemainderRequested: EventHandler = async (envelope) => {
  const parentId = idOf(envelope.payload);
  const remaining = remainingQuantity(envelope.payload.remaining_quantity);
  await withTransaction(async (db) => {
    if ((await createRemainder(db, parentId, remaining)) === "done") return;
    // Durable pending operation: one job per parent, retried until the configuration is back.
    const waiting = await query(
      "SELECT 1 FROM scheduled_job WHERE job_type = $1 AND aggregate_id = $2 AND status IN ('pending', 'leased')",
      [REMAINDER_JOB, parentId], db,
    );
    if (waiting.length === 0) {
      await scheduleJob(db, { jobType: REMAINDER_JOB, aggregateId: parentId, payload: { remaining_quantity: remaining.toDecimal() }, runAt: await dbNow(db) });
    }
  });
};

/** Retries a remainder that waited for configuration. Throwing keeps the job pending for the next attempt. */
export async function runRemainder(job: Job, workerId: string): Promise<void> {
  const outcome = await withTransaction(async (db) => {
    const result = await createRemainder(db, job.aggregateId!, remainingQuantity(job.payload.remaining_quantity));
    if (result === "done") await finishJob(db, job, workerId);
    return result;
  });
  if (outcome !== "done") throw new Error("remainder is waiting for configuration");
}

/**
 * Decision D-151: records who holds a finalized allocation, so that party alone is shown the
 * producer and the exact delivery location. Repeated delivery of the event changes nothing.
 */
export const onAllocationFinalized: EventHandler = async (envelope) => {
  const p = envelope.payload;
  const finalizedAt = new Date(String(p.finalized_at));
  if (typeof p.participant_party_id !== "string" || typeof p.allocation_id !== "string" || Number.isNaN(finalizedAt.getTime())) {
    throw new Error("allocation.finalized has no counterparty");
  }
  await query(
    `INSERT INTO opportunity_counterparty (opportunity_id, party_id, allocation_id, finalized_at, source_event_id)
     SELECT o.opportunity_id, $2, $3, $4, $5 FROM opportunity o WHERE o.opportunity_id = $1
     ON CONFLICT DO NOTHING`,
    [idOf(p), p.participant_party_id, p.allocation_id, finalizedAt, envelope.event_id],
  );
};

export const EVENT_HANDLERS: Record<string, EventHandler> = {
  "allocation.finalized": onAllocationFinalized,
  "competition.allocation_started": onAllocationStarted,
  "competition.closed_no_winner": onClosedNoWinner,
  "competition.closed_allocated": onClosedAllocated,
  "competition.remainder_requested": onRemainderRequested,
};
