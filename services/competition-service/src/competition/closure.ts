import { recordInvoiceObligation } from "./invoice-issuance";
import { randomUUID } from "crypto";
import type { PoolClient } from "pg";
import { allocateByRank, nextReserve, type Grant } from "../domain/allocation";
import { Frac, mustNumeric, parseDecimal } from "../domain/decimal";
import { evaluate } from "../domain/scoring";
import { query, withTransaction } from "../infra/db";
import { cancelPendingJobs, deferJob, finishJob, scheduleJob, type Job } from "../infra/jobs";
import { enqueueEvent } from "../infra/outbox";
import { testMarkOf, testStandingForMark, type TestListing } from "../infra/party-test-standing-port";
import { confirmationRetrySeconds, resultConfirmationPort } from "../infra/result-confirmation-port";
import { syntheticOnly } from "../infra/synthetic-only";
import { stopInstructions } from "./offers";
import { FREEZING_CAUSE, recordFreezeStep } from "./freeze";
import { KNOWN_CAUSES, partyRestrictionState, partyRestrictionSyncEnabled } from "./party-restriction";
import { parseSchedule } from "../domain/tiered";
import { determineTiers, lockParties, recordClosedAllocated, type Determination, type TieredConditions } from "./volume-ledger";
import {
  bumpLock,
  dbClock,
  loadCompetition,
  loadEffectiveOffers,
  lockCompetition,
  recomputeRanking,
  toRankedOffers,
  type Clock,
  type ClockFn,
  type Competition,
  type EffectiveOffer,
} from "./store";

export const END_JOB = "competition_end";

/** What identity said about the parties of a competition, read before the transaction that selects. */
type AskedBefore = { listing: TestListing; parties: Set<string> };
/**
 * Where only test accounts may act (D-362): the organizer and everybody who holds an offer are asked
 * before the end runs, for the test mark of the selections alone. Nothing is decided by it, and an offer
 * made after this reading gets "not known". Elsewhere nobody is asked.
 */
async function askedBeforeEnd(opportunityId: string): Promise<AskedBefore | undefined> {
  if (!syntheticOnly()) return undefined;
  const rows = await query<{ party_id: string }>(
    `SELECT organizer_party_id AS party_id FROM competition_opportunity WHERE opportunity_id = $1
     UNION SELECT participant_party_id FROM offer WHERE opportunity_id = $1`,
    [opportunityId]);
  const parties = new Set(rows.map((r) => r.party_id));
  // One limit on the whole reading: the jobs run one after the other, and this one must stay far inside its lease.
  return { listing: await testStandingForMark([...parties]), parties };
}
export const RESERVATION_JOB = "reservation_expiry";
export const ALLOCATION_RESUME_JOB = "allocation_resume";

const HALF = Frac.of(1n, 2n);

/** The bound tariff: one rate for everybody, or a schedule from which each liable party gets its own tier. */
type Tariff = { model: "fixed"; percent: Frac } | { model: "tiered"; conditions: TieredConditions };

type AllocationTerms = {
  tariff: Tariff;
  tariffConfigVersionId: string;
  responseHours: number;
  deadlineConfigVersionId: string;
};

type TermsResult = { ok: true; terms: AllocationTerms } | { ok: false; hold: string };

/**
 * Everything needed to create an allocation together with its two fee records
 * (architecture.md §4.1; fees-invoices-payment.md §2–§3).
 *
 * The tariff and the deadlines are the conditions bound to the opportunity when it was
 * published (Decision D-155), not the configuration in force now, so a later publication
 * changes neither a first allocation nor a reserve replacement. When an input is not
 * available the allocation is held. A rate is never invented and the Fixed model is never
 * substituted for a bound Tiered model.
 */
function resolveAllocationTerms(competition: Competition): TermsResult {
  if (competition.transactionCurrency !== "IRR") {
    // Decision D-016: a non-IRR fee basis needs the opportunity's fixed fee FX rate (fx-rate-policy.md).
    return { ok: false, hold: "fee_fx_rate_unavailable" };
  }
  const bound = competition.feeConditions;
  if (!bound) return { ok: false, hold: "fee_conditions_not_bound" };
  let tariff: Tariff;
  if (bound.tariffModel === "tiered") {
    // The bound window and schedule (D-155). An incomplete Tiered binding is held; Fixed is not used in its place.
    const days = bound.tieredWindowDays;
    if (days === null || days < 1 || !bound.tieredSchedule || !parseSchedule(bound.tieredSchedule)) {
      return { ok: false, hold: "tariff_configuration_unavailable" };
    }
    tariff = { model: "tiered", conditions: { windowDays: days, schedule: bound.tieredSchedule, configVersionId: bound.configVersionId } };
  } else {
    const feePercent = bound.fixedPercent ? parseDecimal(bound.fixedPercent) : null;
    if (!feePercent) return { ok: false, hold: "tariff_configuration_unavailable" };
    tariff = { model: "fixed", percent: feePercent };
  }
  const responseHours = Number(bound.responseDeadlineHours);
  if (!Number.isFinite(responseHours) || responseHours <= 0) return { ok: false, hold: "deadline_configuration_unavailable" };
  return {
    ok: true,
    terms: { tariff, tariffConfigVersionId: bound.configVersionId, responseHours, deadlineConfigVersionId: bound.configVersionId },
  };
}

type Tiers = Map<string, Determination> | null;

/**
 * Under a bound Tiered model: the tier of the organizer and of every participant who may be
 * allocated now, from settled volume recorded before today (D-029, D-166). Decided before
 * any allocation row is written, so a party whose ledger cannot be used holds the whole
 * step instead of leaving half of it behind.
 */
async function resolveTiers(
  db: PoolClient, competition: Competition, terms: AllocationTerms, participantPartyIds: string[], clock: Clock,
): Promise<{ ok: true; tiers: Tiers } | { ok: false; hold: string }> {
  if (terms.tariff.model !== "tiered") return { ok: true, tiers: null };
  const result = await determineTiers(db, [competition.organizerPartyId, ...participantPartyIds], terms.tariff.conditions, clock);
  return result.ok ? { ok: true, tiers: result.byParty } : result;
}

/** Decision D-035: full-precision intermediates, one round-half-up to whole IRR at the end. */
export function feeAmountIrr(basis: Frac, percent: Frac): string {
  return basis.mul(percent).div(Frac.HUNDRED).add(HALF).toFixedTruncated(0);
}

export function addHours(clock: Clock, hours: number): string {
  return new Date(Number(clock.ms) + Math.round(hours * 3_600_000)).toISOString();
}

/**
 * Creates one provisional allocation and, in the same transaction, the record of what each liable
 * party would owe (Decisions D-109, D-205). No invoice is issued, no debt is posted and no payment
 * clock starts here: those belong to the establishment of the transaction (D-326, D-337).
 */
async function createAllocation(
  db: PoolClient,
  competition: Competition,
  grant: Grant,
  offer: EffectiveOffer,
  terms: AllocationTerms,
  clock: Clock,
  isReserve: boolean,
  tiers: Tiers,
  asked?: AskedBefore,
): Promise<string> {
  const allocationId = randomUUID();
  const expiresAt = addHours(clock, terms.responseHours);
  const seq = await query<{ n: number }>(
    "SELECT COALESCE(max(allocation_seq), 0) + 1 AS n FROM allocation WHERE opportunity_id = $1 AND offer_id = $2",
    [competition.opportunityId, grant.offerId],
    db,
  );
  await query(
    `INSERT INTO allocation
       (allocation_id, opportunity_id, offer_id, allocation_seq, participant_party_id, accepted_quantity, unit_price,
        rank_at_selection, status, is_reserve_invitation, reservation_expires_at, deadline_config_version_id,
        created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'provisional', $9, $10, $11, $12, $12)`,
    [
      allocationId, competition.opportunityId, grant.offerId, seq[0].n, offer.participantPartyId,
      grant.quantity.toDecimal(), grant.price.toDecimal(), grant.rank, isReserve, expiresAt,
      terms.deadlineConfigVersionId, clock.iso,
    ],
    db,
  );

  // allocation amount = accepted quantity × that winner's own submitted unit price (§3).
  const basis = grant.quantity.mul(grant.price);
  const liable: Array<[string, string]> = [
    ["organizer", competition.organizerPartyId],
    ["winning_participant", offer.participantPartyId],
  ];
  // Decision D-326: no invoice is issued here. What each side would owe is stored with the terms of
  // this moment; the invoice, when issuance is enabled, is issued at establishment (result-confirmation.ts).
  // An allocation that is released before that never gets one (D-337).
  for (const [side, partyId] of liable) {
    // Fixed: one rate. Tiered: the rate of this party's own tier, applied to the whole basis (D-170).
    const determination = terms.tariff.model === "tiered" ? tiers?.get(partyId) : undefined;
    if (terms.tariff.model === "tiered" && !determination) throw new Error("Tier determination missing for a liable party");
    const percent = terms.tariff.model === "fixed" ? terms.tariff.percent : determination!.percent;
    await recordInvoiceObligation(db, {
      allocationId, liablePartyId: partyId, liableSide: side, opportunityId: competition.opportunityId,
      feeBasisAmount: basis.toDecimal(), feeAmountIrr: feeAmountIrr(basis, percent), feeRatePercent: percent.toDecimal(), tariffModel: terms.tariff.model,
      tariffConfigVersionId: terms.tariffConfigVersionId, tierDeterminationId: determination?.determinationId ?? null, recordedAt: clock.iso,
    });
  }

  // No window runs while the code cannot be asked for: the allocation is held from its first moment,
  // and the job gives it a full window when the feature is open (result-confirmation.ts).
  const held = !resultConfirmationPort().enabled();
  if (held) {
    await query("UPDATE allocation SET confirmation_window_held_at = $2 WHERE allocation_id = $1", [allocationId, clock.iso], db);
  }
  await scheduleJob(db, {
    jobType: RESERVATION_JOB,
    aggregateId: competition.opportunityId,
    payload: { allocation_id: allocationId, expires_at: expiresAt },
    runAt: held ? new Date(Number(clock.ms) + confirmationRetrySeconds() * 1000).toISOString() : expiresAt,
  });
  await enqueueEvent(db, {
    eventType: isReserve ? "reserve.invited" : "allocation.created",
    aggregateId: competition.opportunityId,
    actorId: "system",
    anonymousAlias: offer.alias,
    payload: {
      allocation_id: allocationId, opportunity_id: competition.opportunityId, offer_id: grant.offerId,
      participant_party_id: offer.participantPartyId, organizer_party_id: competition.organizerPartyId,
      accepted_quantity: grant.quantity.toDecimal(), unit_price: grant.price.toDecimal(),
      transaction_currency: competition.transactionCurrency, rank: grant.rank, status: "provisional",
      is_reserve_invitation: isReserve, reservation_expires_at: expiresAt,
      // Always empty since D-326: no invoice exists at selection. Kept so that readers of the event need no change.
      invoice_ids: [],
      // Decision D-291: both sides confirm before this instant; equal to reservation_expires_at. While the
      // window is held no deadline runs: the real one comes with allocation.confirmation_deadline_extended.
      confirm_deadline: held ? null : expiresAt,
      window_held: held,
      // D-362, the meaning of the mark on allocation.established: what identity said about both parties just
      // before this selection. null where only test accounts may act and nobody was asked on this path (a
      // reserve invited when quantity became free, a selection resumed later) or an answer could not be read.
      synthetic_test: testMarkOf(asked?.listing, [competition.organizerPartyId, offer.participantPartyId], asked?.parties),
    },
  });
  return allocationId;
}

async function setHold(db: PoolClient, competition: Competition, reason: string | null): Promise<void> {
  await query(
    "UPDATE competition_opportunity SET finalization_hold_reason = $2, updated_at = clock_timestamp() WHERE opportunity_id = $1",
    [competition.opportunityId, reason],
    db,
  );
  competition.finalizationHoldReason = reason;
}

export function resumeDelaySeconds(): number {
  const value = Number(process.env.ALLOCATION_HOLD_RETRY_SECONDS);
  if (!Number.isInteger(value) || value <= 0) throw new Error("ALLOCATION_HOLD_RETRY_SECONDS is not configured");
  return value;
}

async function scheduleResume(db: PoolClient, competition: Competition, clock: Clock): Promise<void> {
  await cancelPendingJobs(db, ALLOCATION_RESUME_JOB, competition.opportunityId);
  await scheduleJob(db, {
    jobType: ALLOCATION_RESUME_JOB,
    aggregateId: competition.opportunityId,
    runAt: new Date(Number(clock.ms) + resumeDelaySeconds() * 1000).toISOString(),
  });
}

async function closeNoWinner(db: PoolClient, competition: Competition, reason: string, clock: Clock): Promise<void> {
  await query(
    `UPDATE competition_opportunity
        SET outcome = 'closed_no_winner', outcome_reason = $2, finalization_hold_reason = NULL, updated_at = clock_timestamp()
      WHERE opportunity_id = $1`,
    [competition.opportunityId, reason],
    db,
  );
  await enqueueEvent(db, {
    eventType: "competition.closed_no_winner",
    aggregateId: competition.opportunityId,
    actorId: "system",
    // The organizer is named for the notice to the organizer; the event stays inside the platform.
    payload: { opportunity_id: competition.opportunityId, organizer_party_id: competition.organizerPartyId, reason, decided_at: clock.iso },
  });
}

/**
 * Initial rank-order allocation from the closed ranking (Decision D-008, §13).
 * Runs at the end of the competition and again from the resume job while a hold lasts.
 * It is a no-op once any allocation row exists.
 */
async function allocateInitial(db: PoolClient, competition: Competition, clock: Clock, asked?: AskedBefore): Promise<void> {
  const existing = await query("SELECT 1 FROM allocation WHERE opportunity_id = $1 LIMIT 1", [competition.opportunityId], db);
  if (existing.length > 0) return;

  const offers = await loadEffectiveOffers(db, competition.opportunityId);
  const ranked = toRankedOffers(evaluate(competition.scoring, offers), offers);
  const outcome = allocateByRank(competition.conditions, ranked);
  if (outcome.result === "no_winner") {
    await closeNoWinner(db, competition, outcome.reason, clock);
    return;
  }

  // `Ended` → `Allocating` needs valid offers and a formable allocation
  // (opportunity-publishing.md §2). Announced once, on the first pass only.
  if (competition.finalizationHoldReason === null) {
    await enqueueEvent(db, {
      eventType: "competition.allocation_started",
      aggregateId: competition.opportunityId,
      actorId: "system",
      payload: { opportunity_id: competition.opportunityId, closed_at: competition.endTime.toISOString() },
    });
  }

  const resolved = resolveAllocationTerms(competition);
  if (!resolved.ok) {
    // The closed ranking and the closure record stay as they are; nothing is fabricated.
    await setHold(db, competition, resolved.hold);
    // Missing fee conditions can never be bound later (the V8 guard), so nothing retries.
    if (competition.feeConditions) await scheduleResume(db, competition, clock);
    return;
  }
  const byId = new Map(offers.map((offer) => [offer.offerId, offer]));
  const tiered = await resolveTiers(db, competition, resolved.terms, outcome.grants.map((g) => byId.get(g.offerId)!.participantPartyId), clock);
  if (!tiered.ok) {
    await setHold(db, competition, tiered.hold);
    await scheduleResume(db, competition, clock);
    return;
  }
  await setHold(db, competition, null);
  for (const grant of outcome.grants) {
    await createAllocation(db, competition, grant, byId.get(grant.offerId)!, resolved.terms, clock, false, tiered.tiers, asked);
  }
}

/**
 * Standard completion at the scheduled end (Decision D-025: the scheduled end is the actual
 * end; there is no competition-time extension of any kind).
 */
/** How long the end of a competition waits before it asks again whether its organizer's restriction is known. */
function endDeferralSeconds(): number {
  const seconds = Number(process.env.PARTY_RESTRICTION_DEFER_SECONDS);
  return Number.isInteger(seconds) && seconds > 0 ? seconds : 60;
}

/**
 * A frozen competition that reaches its original end is cancelled without winners (D-243 item 3,
 * D-256 items 4 and 5): no ranking is recomputed, no allocation is made, and offers and their
 * history stay as they were. This does not depend on what is known of the organizer at that moment.
 */
async function cancelFrozenAtEnd(
  db: PoolClient, competition: Competition, clock: Clock, basis: { revision?: number | null; causeSince?: string | null } = {},
): Promise<void> {
  const opportunityId = competition.opportunityId;
  const endTime = competition.endTime.toISOString();
  await query(
    `UPDATE competition_opportunity
        SET phase = 'cancelled', closed_at = end_time, outcome_reason = 'frozen_at_original_end',
            end_deferred_at = NULL, end_deferral_reason = NULL, updated_at = clock_timestamp()
      WHERE opportunity_id = $1`,
    [opportunityId], db);
  await stopInstructions(db, opportunityId, null, "stopped", "competition_cancelled");
  await recordFreezeStep(db, opportunityId, "cancelled_at_end", "frozen_at_original_end", clock.iso, basis);
  await enqueueEvent(db, {
    eventType: "competition.cancelled_while_frozen",
    aggregateId: opportunityId,
    actorId: "system",
    payload: {
      opportunity_id: opportunityId, cancelled_at: endTime, processed_at: clock.iso,
      frozen_at: competition.frozenAt ? competition.frozenAt.toISOString() : null, reason: "frozen_at_original_end",
    },
  });
  await bumpLock(db, opportunityId);
}

export async function runCompetitionEnd(job: Job, workerId: string, clockFn: ClockFn = dbClock): Promise<void> {
  const opportunityId = job.aggregateId!;
  const asked = await askedBeforeEnd(opportunityId);
  await withTransaction(async (db) => {
    if (!(await lockCompetition(db, opportunityId))) return finishJob(db, job, workerId);
    const competition = (await loadCompetition(db, opportunityId))!;
    if (competition.phase !== "open") return finishJob(db, job, workerId);
    const clock = await clockFn(db);
    if (clock.ms < competition.endMs) throw new Error("Competition end job ran before the scheduled end");
    // TD-014: a competition that was never activated admitted nothing, and this service decides no
    // outcome for it. It stays open and unactivated until `opportunity.cancelled` arrives, or until a
    // late `opportunity.activated` dated before the end schedules this job again.
    if (!competition.activatedAt) {
      console.log(JSON.stringify({ service: "competition-service", event: "competition_unactivated_past_end", opportunityId, endTime: competition.endTime.toISOString(), observedAt: clock.iso }));
      return finishJob(db, job, workerId);
    }

    if (competition.frozenAt) {
      await cancelFrozenAtEnd(db, competition, clock);
      return finishJob(db, job, workerId);
    }
    // Only while the copy of identity's restrictions is kept. Without it nothing here reads it, and
    // the end runs as it always did. A wait recorded while the copy was kept ends here then: nothing
    // asks for it any more, and the record says so.
    if (!partyRestrictionSyncEnabled() && competition.endDeferredAt) {
      await query(
        `UPDATE competition_opportunity SET end_deferred_at = NULL, end_deferral_reason = NULL, updated_at = clock_timestamp() WHERE opportunity_id = $1`, [opportunityId], db);
      await recordFreezeStep(db, opportunityId, "end_deferral_lifted", competition.endDeferralReason ?? "party_restriction_unknown", clock.iso);
    }
    if (partyRestrictionSyncEnabled()) {
      const organizer = await partyRestrictionState(competition.organizerPartyId, db);
      const withoutRule = organizer.state === "known" && organizer.causes.some((item) => !(KNOWN_CAUSES as readonly string[]).includes(item.cause));
      const waitFor = organizer.state === "unknown" ? "party_restriction_unknown" : withoutRule ? "party_restriction_cause_without_rule" : null;
      if (waitFor) {
        // Selecting winners cannot be undone, so it waits. The end time is not changed and no offer is
        // admitted meanwhile (the window is over); the wait is on record with its reason, and the end
        // runs under the state that is known once it is known.
        if (competition.endDeferralReason !== waitFor) {
          await query(
            `UPDATE competition_opportunity SET end_deferred_at = COALESCE(end_deferred_at, $2), end_deferral_reason = $3, updated_at = clock_timestamp() WHERE opportunity_id = $1`,
            [opportunityId, clock.iso, waitFor], db);
          await recordFreezeStep(db, opportunityId, "end_deferred", waitFor, clock.iso, { revision: organizer.state === "known" ? organizer.revision : null });
        }
        return deferJob(db, job, workerId, new Date(Number(clock.ms) + endDeferralSeconds() * 1000));
      }
      if (competition.endDeferredAt) {
        await query(
          `UPDATE competition_opportunity SET end_deferred_at = NULL, end_deferral_reason = NULL, updated_at = clock_timestamp() WHERE opportunity_id = $1`, [opportunityId], db);
        await recordFreezeStep(db, opportunityId, "end_deferral_lifted", competition.endDeferralReason ?? "party_restriction_unknown", clock.iso);
      }
      // The revocation began before the end but was learned of too late to freeze in time: the
      // competition counts as frozen at its end all the same (D-238 item 3, D-243 item 3).
      const revocation = organizer.state === "known" ? organizer.causes.find((item) => item.cause === FREEZING_CAUSE) : undefined;
      if (revocation && Date.parse(revocation.since) < competition.endTime.getTime()) {
        await cancelFrozenAtEnd(db, competition, clock, { revision: organizer.state === "known" ? organizer.revision : null, causeSince: revocation.since });
        return finishJob(db, job, workerId);
      }
    }

    await stopInstructions(db, opportunityId, null, "stopped", "window_closed");
    const { evaluation, offers } = await recomputeRanking(db, competition);
    const byId = new Map(offers.map((offer) => [offer.offerId, offer]));

    await query(
      `UPDATE competition_opportunity
          SET phase = 'closed', closed_at = end_time, outcome = 'allocating', updated_at = clock_timestamp()
        WHERE opportunity_id = $1`,
      [opportunityId],
      db,
    );
    competition.phase = "closed";
    competition.outcome = "allocating";

    // Immutable evidence of the final state (§9.3, §17).
    await query(
      `INSERT INTO competition_closure_record (opportunity_id, closed_at, rule_version, record, created_at)
       VALUES ($1, $2, $3, $4::jsonb, clock_timestamp())`,
      [
        opportunityId,
        competition.endTime,
        competition.ruleVersion,
        JSON.stringify({
          processed_at: clock.iso,
          pmin: evaluation.pmin?.toDecimal() ?? null,
          pmax: evaluation.pmax?.toDecimal() ?? null,
          offers: evaluation.ranked.map((entry) => {
            const offer = byId.get(entry.offerId)!;
            return {
              rank: entry.rank,
              offer_id: offer.offerId,
              offer_version_id: offer.offerVersionId,
              version_no: offer.versionNo,
              participant_party_id: offer.participantPartyId,
              alias: offer.alias,
              unit_price: offer.price.toDecimal(),
              quantity: offer.quantity.toDecimal(),
              all_or_nothing: offer.allOrNothing,
              min_acceptable_quantity: offer.minAcceptableQuantity?.toDecimal() ?? null,
              submission_ms: offer.submissionMs.toString(),
              registration_number: offer.registrationNumber.toString(),
              score: {
                final: entry.finalScore.toRatio(),
                price: entry.priceScore.toRatio(),
                quantity: entry.quantityScore.toRatio(),
              },
            };
          }),
        }),
      ],
      db,
    );

    await allocateInitial(db, competition, clock, asked);
    await bumpLock(db, opportunityId);
    await finishJob(db, job, workerId);
  });
}

/** Retries a held allocation step once its inputs may have become available. */
export async function runAllocationResume(job: Job, workerId: string, clockFn: ClockFn = dbClock): Promise<void> {
  const opportunityId = job.aggregateId!;
  await withTransaction(async (db) => {
    if (!(await lockCompetition(db, opportunityId))) return finishJob(db, job, workerId);
    const competition = (await loadCompetition(db, opportunityId))!;
    if (competition.phase === "closed" && competition.outcome === "allocating" && competition.finalizationHoldReason) {
      const clock = await clockFn(db);
      const existing = await query("SELECT 1 FROM allocation WHERE opportunity_id = $1 LIMIT 1", [opportunityId], db);
      if (existing.length === 0) await allocateInitial(db, competition, clock);
      else await fillFreeQuantity(db, competition, clock);
      await bumpLock(db, opportunityId);
    }
    await finishJob(db, job, workerId);
  });
}

type AllocationRow = {
  allocation_id: string;
  offer_id: string;
  participant_party_id: string;
  accepted_quantity: string;
  status: "provisional" | "finalized" | "released" | "superseded";
  is_reserve_invitation: boolean;
  reservation_expires_at: Date | null;
  confirmed_at: Date | null;
};

async function loadAllocations(db: PoolClient, opportunityId: string): Promise<AllocationRow[]> {
  return query<AllocationRow>(
    `SELECT allocation_id, offer_id, participant_party_id, accepted_quantity::text, status, is_reserve_invitation,
            reservation_expires_at, confirmed_at
       FROM allocation WHERE opportunity_id = $1 ORDER BY created_at, allocation_id`,
    [opportunityId],
    db,
  );
}

/**
 * Offers released quantity to the next valid reserves in rank order (Decision D-039,
 * §14.2–§14.4), then decides whether the competition is complete.
 *
 * Each offer is tried at most once. Quantity held by other live allocations is not touched.
 */
async function fillFreeQuantity(db: PoolClient, competition: Competition, clock: Clock): Promise<void> {
  const allocations = await loadAllocations(db, competition.opportunityId);
  const live = allocations.filter((a) => a.status === "provisional" || a.status === "finalized");
  let free = live.reduce((left, a) => left.sub(mustNumeric(a.accepted_quantity)), competition.conditions.qcap);
  let liveCount = live.length;
  const tried = new Set(allocations.map((a) => a.offer_id));

  const offers = await loadEffectiveOffers(db, competition.opportunityId);
  const ranked = toRankedOffers(evaluate(competition.scoring, offers), offers);
  const byId = new Map(offers.map((offer) => [offer.offerId, offer]));
  const cap = competition.conditions.maxWinnerCount;
  // Every party that can be reached below, locked once and in one order (see lockParties).
  if (competition.feeConditions?.tariffModel === "tiered") {
    await lockParties(db, [competition.organizerPartyId, ...offers.map((o) => o.participantPartyId)]);
  }

  let held: string | null = null;
  while (free.isPositive() && (cap === null || liveCount < cap)) {
    const grant = nextReserve(competition.conditions, ranked, tried, free);
    if (!grant) break;
    const resolved = resolveAllocationTerms(competition);
    if (!resolved.ok) {
      held = resolved.hold;
      break;
    }
    const offer = byId.get(grant.offerId)!;
    const tiered = await resolveTiers(db, competition, resolved.terms, [offer.participantPartyId], clock);
    if (!tiered.ok) {
      held = tiered.hold;
      break;
    }
    await createAllocation(db, competition, grant, offer, resolved.terms, clock, true, tiered.tiers);
    tried.add(grant.offerId);
    free = free.sub(grant.quantity);
    liveCount++;
  }
  if (held) {
    await setHold(db, competition, held);
    await scheduleResume(db, competition, clock);
    return;
  }
  await settleOutcome(db, competition, clock);
}

/**
 * Decides the terminal outcome once no provisional reservation is left. A suspended confirmation
 * (Decision D-291) is still provisional, so the competition stays open while one exists.
 *
 * If finalized allocations exist but the announced minimum total or full completion is no
 * longer met after reserves were exhausted, no rule says how the remaining finalized
 * allocations are treated (§14.4 forbids cancelling them unexamined). The competition is
 * then held for an owner-approved procedure instead of being closed either way.
 */
export async function settleOutcome(db: PoolClient, competition: Competition, clock: Clock): Promise<void> {
  const allocations = await loadAllocations(db, competition.opportunityId);
  if (allocations.some((a) => a.status === "provisional")) {
    if (competition.finalizationHoldReason) await setHold(db, competition, null);
    return;
  }
  const finalized = allocations.filter((a) => a.status === "finalized");
  if (finalized.length === 0) {
    await closeNoWinner(db, competition, "reserves_exhausted", clock);
    return;
  }
  const total = finalized.reduce((sum, a) => sum.add(mustNumeric(a.accepted_quantity)), Frac.ZERO);
  const { conditions } = competition;
  const remainder = conditions.qcap.sub(total);
  if (
    (conditions.minTotalAllocation && total.lt(conditions.minTotalAllocation)) ||
    (conditions.fullCompletionRequired && remainder.isPositive())
  ) {
    await setHold(db, competition, "minimum_total_not_met_after_reserves");
    return;
  }

  // Decisions D-009 / D-010: one remainder publication, never from a remainder opportunity.
  const requestRemainder = remainder.isPositive() && competition.automaticExtensionEnabled && !competition.isRemainder;
  await query(
    `UPDATE competition_opportunity
        SET outcome = 'closed_allocated', outcome_reason = NULL, finalization_hold_reason = NULL,
            remainder_requested_quantity = $2, updated_at = clock_timestamp()
      WHERE opportunity_id = $1`,
    [competition.opportunityId, requestRemainder ? remainder.toDecimal() : null],
    db,
  );
  // Decision D-167: from this instant a settled fee invoice of a finalized allocation qualifies as volume.
  await recordClosedAllocated(db, competition.opportunityId, clock);
  await enqueueEvent(db, {
    eventType: "competition.closed_allocated",
    aggregateId: competition.opportunityId,
    actorId: "system",
    payload: {
      opportunity_id: competition.opportunityId,
      allocated_quantity: total.toDecimal(),
      remaining_quantity: remainder.toDecimal(),
      winner_count: finalized.length,
      decided_at: clock.iso,
    },
  });
  if (requestRemainder) {
    await enqueueEvent(db, {
      eventType: "competition.remainder_requested",
      aggregateId: competition.opportunityId,
      actorId: "system",
      payload: { opportunity_id: competition.opportunityId, remaining_quantity: remainder.toDecimal() },
    });
  }
}

export async function releaseAllocation(
  db: PoolClient,
  competition: Competition,
  allocation: AllocationRow,
  reason: string,
  clock: Clock,
  actorId: string,
  listing?: TestListing | null,
): Promise<void> {
  const parties = [competition.organizerPartyId, allocation.participant_party_id];
  await query(
    `UPDATE allocation
        SET status = 'released', released_at = $2, release_reason = $3, reservation_expires_at = NULL, updated_at = $2
      WHERE allocation_id = $1 AND status = 'provisional'`,
    [allocation.allocation_id, clock.iso, reason],
    db,
  );
  await cancelPendingJobs(db, RESERVATION_JOB, competition.opportunityId, { allocation_id: allocation.allocation_id });
  // A released allocation has no invoice (D-326) and never gets one (D-337). Its stored obligations
  // stay as they were recorded; nothing here closes or changes them.
  await enqueueEvent(db, {
    eventType: "allocation.released",
    aggregateId: competition.opportunityId,
    actorId,
    payload: {
      allocation_id: allocation.allocation_id, opportunity_id: competition.opportunityId,
      offer_id: allocation.offer_id, reason, released_at: clock.iso,
      // TD-036: the two parties of the released allocation, so that a reader need not look them up.
      participant_party_id: allocation.participant_party_id, organizer_party_id: competition.organizerPartyId,
      // D-362: the mark as on allocation.established; null where only test accounts may act and it is not known.
      synthetic_test: testMarkOf(listing, parties),
    },
  });
  if (allocation.is_reserve_invitation && reason.endsWith("deadline_expired")) {
    await enqueueEvent(db, {
      eventType: "reserve.expired",
      aggregateId: competition.opportunityId,
      actorId: "system",
      payload: {
        allocation_id: allocation.allocation_id, opportunity_id: competition.opportunityId, reason,
        participant_party_id: allocation.participant_party_id, organizer_party_id: competition.organizerPartyId,
        synthetic_test: testMarkOf(listing, parties),
      },
    });
  }
  await fillFreeQuantity(db, competition, clock);
  await bumpLock(db, competition.opportunityId);
}
