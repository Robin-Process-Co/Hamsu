import { randomUUID } from "crypto";
import { parseDecimal, mustNumeric } from "../domain/decimal";
import { decideAutoBid } from "../domain/autobid";
import { validateOffer, type OfferTerms } from "../domain/validation";
import { readConfig } from "../infra/config";
import { query, withTransaction } from "../infra/db";
import { badRequest, conflict, DomainError, forbidden, notFound, unavailable } from "../infra/errors";
import { identityPort, type Actor } from "../infra/identity";
import { cancelPendingJobs, finishJob, type Job } from "../infra/jobs";
import { enqueueEvent } from "../infra/outbox";
import {
  AUTOBID_JOB,
  loadOfferHead,
  scheduleAutoCheck,
  writeAcceptedVersion,
} from "./offers";
import {
  complianceSatisfied,
  dbClock,
  isWithinWindow,
  loadCompetition,
  loadEffectiveOffers,
  lockCompetition,
  type ClockFn,
} from "./store";

/** Why an active instruction is submitting nothing for now (Decision D-152). */
export type AutoBidHold = "compliance_incomplete" | "participation_not_allowed" | "eligibility_unverified";

/** Answers whether the account that configured the instruction may still bid for this party. */
export type EligibilityFn = (accountId: string | null, partyId: string) => Promise<"allowed" | "not_allowed" | "unverified">;

/**
 * The same identity decision a manual offer needs, read again for every automatic check.
 * An answer that cannot be obtained is never treated as eligible.
 */
export const identityEligibility: EligibilityFn = async (accountId, partyId) => {
  if (!accountId) return "unverified";
  try {
    const context = await identityPort().participationContext(accountId);
    return context.partyId === partyId && context.participant.allowed ? "allowed" : "not_allowed";
  } catch {
    return "unverified";
  }
};

/** The largest value `automatic_bid_instruction.interval_seconds` (INT) holds; about 68 years. */
const MAX_STORED_INTERVAL_SECONDS = 2_147_483_647;

export type AutoBidInput = { opportunityId: string; limitPrice: unknown; intervalSeconds?: unknown };

/**
 * Enables, reconfigures or re-enables automatic bidding for one participant and
 * opportunity (competition-rules.md §6.1, §6.7).
 *
 * The limit is a buy ceiling for an auction and a sell floor for a tender. The next check
 * is always one interval after this call (Decision D-004); no check runs immediately.
 * When no offer exists yet, the first check is scheduled when the initial offer is accepted.
 */
export async function configureAutoBid(actor: Actor, input: AutoBidInput, clockFn: ClockFn = dbClock) {
  const limit = parseDecimal(input.limitPrice);
  if (!limit || !limit.isPositive()) throw badRequest("VALIDATION_FAILED", "limitPrice must be a positive decimal string");

  return withTransaction(async (db) => {
    if (!(await lockCompetition(db, input.opportunityId))) throw notFound("Competition not found");
    const competition = (await loadCompetition(db, input.opportunityId))!;
    // Decision D-155: without bound fee conditions no allocation can ever be formed, so the
    // competition takes no offers. Nothing is recorded against the participant.
    if (!competition.feeConditions) {
      throw conflict("FEE_CONDITIONS_NOT_BOUND", "This competition is restricted and does not accept offers");
    }
    if (actor.partyId === competition.organizerPartyId) {
      throw forbidden("ORGANIZER_CANNOT_PARTICIPATE", "The organizer cannot bid on its own opportunity");
    }
    const clock = await clockFn(db);
    if (competition.phase !== "open" || clock.ms >= competition.endMs) {
      throw conflict("WINDOW_CLOSED", "The competition no longer accepts offers");
    }
    if (competition.frozenAt) throw conflict("COMPETITION_FROZEN", "The competition is paused; automatic bidding cannot be changed now");

    let interval: number;
    if (input.intervalSeconds === undefined || input.intervalSeconds === null) {
      // §6.1: the default interval is published configuration, not a constant in code.
      const configured = await readConfig<number>("autobid.default_interval_seconds", db);
      interval = Number(configured?.value);
      if (!Number.isInteger(interval) || interval <= 0) {
        throw badRequest("VALIDATION_FAILED", "intervalSeconds is required");
      }
    } else {
      interval = Number(input.intervalSeconds);
      if (!Number.isInteger(interval) || interval <= 0) {
        throw badRequest("VALIDATION_FAILED", "intervalSeconds must be a positive whole number of seconds");
      }
      // Not a rule of the competition (D-158 sets no maximum): the column holds a 32-bit number,
      // and a value beyond it is refused here instead of failing in the database.
      if (interval > MAX_STORED_INTERVAL_SECONDS) {
        throw badRequest("VALIDATION_FAILED", "intervalSeconds is larger than can be stored");
      }
    }
    // Decision D-158: the published minimum is required; without it the instruction is refused.
    const minimum = await readConfig<number>("autobid.min_interval_seconds", db);
    const floor = Number(minimum?.value);
    if (!minimum || !Number.isInteger(floor) || floor < 1) {
      throw unavailable("CONFIGURATION_UNAVAILABLE", "The minimum automatic-bid interval is not published");
    }
    if (interval < floor) {
      throw new DomainError("INTERVAL_BELOW_MINIMUM", "intervalSeconds is below the published minimum", 400, { minimumSeconds: floor });
    }

    const head = await loadOfferHead(db, competition.opportunityId, actor.partyId);
    if (head && head.status !== "active") throw conflict("OFFER_NOT_ACTIVE", "The offer is no longer in the competition");
    if (head?.current) {
      // The limit must not already be behind the participant's own price.
      const behind = competition.params.mode === "auction"
        ? limit.lt(head.current.price)
        : limit.gt(head.current.price);
      if (behind) throw badRequest("LIMIT_BEHIND_CURRENT_PRICE", "The limit is already passed by the current offer");
    }

    const existing = await query<{ instruction_id: string }>(
      `SELECT instruction_id FROM automatic_bid_instruction
        WHERE opportunity_id = $1 AND participant_party_id = $2 FOR UPDATE`,
      [competition.opportunityId, actor.partyId],
      db,
    );
    const instructionId = existing[0]?.instruction_id ?? randomUUID();
    await query(
      `INSERT INTO automatic_bid_instruction
         (instruction_id, opportunity_id, participant_party_id, enabled, limit_price, interval_seconds, status,
          next_check_at, stop_reason, configured_by_account_id, created_at, updated_at)
       VALUES ($1, $2, $3, TRUE, $4, $5, 'active', NULL, NULL, $6, clock_timestamp(), clock_timestamp())
       ON CONFLICT (opportunity_id, participant_party_id) DO UPDATE
         SET enabled = TRUE, limit_price = EXCLUDED.limit_price, interval_seconds = EXCLUDED.interval_seconds,
             status = 'active', next_check_at = NULL, stop_reason = NULL, hold_reason = NULL,
             configured_by_account_id = EXCLUDED.configured_by_account_id, updated_at = clock_timestamp()`,
      [instructionId, competition.opportunityId, actor.partyId, limit.toDecimal(), interval, actor.accountId],
      db,
    );
    await cancelPendingJobs(db, AUTOBID_JOB, competition.opportunityId, { instruction_id: instructionId });
    if (head?.current) await scheduleAutoCheck(db, competition.opportunityId, instructionId, interval, clock);

    return {
      status: "active",
      limitPrice: limit.toDecimal(),
      intervalSeconds: interval,
      nextCheckAt: head?.current ? new Date(Number(clock.ms) + interval * 1000).toISOString() : null,
      serverTime: clock.iso,
    };
  });
}

/** Participant stop. Future automatic submissions end; the current offer is untouched (§6.6). */
export async function stopAutoBid(actor: Actor, opportunityId: string) {
  return withTransaction(async (db) => {
    if (!(await lockCompetition(db, opportunityId))) throw notFound("Competition not found");
    const rows = await query<{ instruction_id: string }>(
      `UPDATE automatic_bid_instruction
          SET status = 'stopped', enabled = FALSE, next_check_at = NULL, stop_reason = 'participant_stop', hold_reason = NULL,
              updated_at = clock_timestamp()
        WHERE opportunity_id = $1 AND participant_party_id = $2 AND status = 'active'
        RETURNING instruction_id`,
      [opportunityId, actor.partyId],
      db,
    );
    if (!rows[0]) throw notFound("No active automatic bidding");
    await cancelPendingJobs(db, AUTOBID_JOB, opportunityId, { instruction_id: rows[0].instruction_id });
    return { status: "stopped" };
  });
}

/** The participant's own instruction. The limit is never returned to anyone else. */
export async function getAutoBid(actor: Actor, opportunityId: string) {
  const rows = await query<{
    status: string;
    limit_price: string | null;
    interval_seconds: number | null;
    next_check_at: Date | null;
    stop_reason: string | null;
    hold_reason: string | null;
  }>(
    `SELECT status, limit_price::text, interval_seconds, next_check_at, stop_reason, hold_reason
       FROM automatic_bid_instruction WHERE opportunity_id = $1 AND participant_party_id = $2`,
    [opportunityId, actor.partyId],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    status: r.status,
    limitPrice: r.limit_price ? mustNumeric(r.limit_price).toDecimal() : null,
    intervalSeconds: r.interval_seconds,
    nextCheckAt: r.next_check_at?.toISOString() ?? null,
    stopReason: r.stop_reason,
    holdReason: r.hold_reason,
  };
}

/**
 * One scheduled check (§6.2–§6.7), run by the job worker.
 *
 * The check takes the competition lock and only then reads ranking and offer state, so it
 * never acts on a state read before an earlier queued check finished. The job is completed
 * in the same transaction as its effect: a crashed worker leaves no half-applied check, and
 * a second worker that later claims the expired lease finds the instruction already moved
 * on and does nothing.
 */
export async function runAutoBidCheck(
  job: Job,
  workerId: string,
  clockFn: ClockFn = dbClock,
  eligibilityFn: EligibilityFn = identityEligibility,
): Promise<void> {
  const opportunityId = job.aggregateId!;
  const instructionId = String(job.payload.instruction_id);
  // Identity is asked before the competition lock is taken, so a slow answer delays nobody else.
  const owner = (await query<{ participant_party_id: string; configured_by_account_id: string | null }>(
    "SELECT participant_party_id, configured_by_account_id FROM automatic_bid_instruction WHERE instruction_id = $1",
    [instructionId],
  ))[0];
  const eligibility = owner ? await eligibilityFn(owner.configured_by_account_id, owner.participant_party_id) : "unverified";
  await withTransaction(async (db) => {
    if (!(await lockCompetition(db, opportunityId))) {
      await finishJob(db, job, workerId);
      return;
    }
    const rows = await query<{
      participant_party_id: string;
      limit_price: string;
      interval_seconds: number;
      status: string;
      next_check_at: Date | null;
      hold_reason: string | null;
    }>(
      `SELECT participant_party_id, limit_price::text, interval_seconds, status, next_check_at, hold_reason
         FROM automatic_bid_instruction WHERE instruction_id = $1 FOR UPDATE`,
      [instructionId],
      db,
    );
    const instruction = rows[0];
    // Stale job: the instruction was stopped or rescheduled after this job was queued.
    if (
      !instruction || instruction.status !== "active" || !instruction.next_check_at ||
      instruction.next_check_at.toISOString() !== String(job.payload.scheduled_for)
    ) {
      await finishJob(db, job, workerId);
      return;
    }

    const competition = (await loadCompetition(db, opportunityId))!;
    const clock = await clockFn(db);
    const partyId = instruction.participant_party_id;
    const stop = async (status: "stopped" | "exhausted", reason: string, notify: boolean) => {
      await query(
        `UPDATE automatic_bid_instruction
            SET status = $2, enabled = FALSE, next_check_at = NULL, stop_reason = $3, hold_reason = NULL, updated_at = clock_timestamp()
          WHERE instruction_id = $1`,
        [instructionId, status, reason],
        db,
      );
      if (notify) {
        // §6.6: the participant is notified immediately; delivery belongs to notifications.md.
        await enqueueEvent(db, {
          eventType: "offer.autobid_stopped",
          aggregateId: opportunityId,
          actorId: "system",
          payload: { opportunity_id: opportunityId, participant_party_id: partyId, reason },
        });
      }
    };

    // Decision D-155: a competition without bound fee conditions takes no offer, automatic or not.
    if (!competition.feeConditions) {
      await stop("stopped", "fee_conditions_not_bound", false);
      await finishJob(db, job, workerId);
      return;
    }

    // Decision D-242 item 2: while the competition is frozen a check submits nothing and keeps its
    // place in the schedule; a check that was held is never made up for later.
    if (competition.phase === "open" && competition.frozenAt && clock.ms < competition.endMs) {
      await scheduleAutoCheck(db, opportunityId, instructionId, instruction.interval_seconds, clock);
      await finishJob(db, job, workerId);
      return;
    }

    // §4.5: outside the window a check submits nothing. Closing does not withdraw the offer.
    // TD-014: before `opportunity.activated` has arrived a check submits nothing either, and comes back later.
    if (competition.phase !== "open" || !competition.activatedAt || !isWithinWindow(clock.ms, competition.startMs, competition.endMs)) {
      if (competition.phase !== "open" || clock.ms >= competition.endMs) {
        await stop("stopped", "window_closed", false);
      } else {
        await scheduleAutoCheck(db, opportunityId, instructionId, instruction.interval_seconds, clock);
      }
      await finishJob(db, job, workerId);
      return;
    }

    const head = await loadOfferHead(db, opportunityId, partyId);
    if (!head || head.status !== "active" || !head.current) {
      await stop("stopped", "no_active_offer", false);
      await finishJob(db, job, workerId);
      return;
    }

    // Decision D-152: the requirements of a manual offer are checked again before every
    // automatic submission. While one is unmet this check submits nothing, the current offer
    // stays as it is, and the next check keeps its place in the schedule. A check that was
    // held is never made up for later.
    const hold: AutoBidHold | null = !(await complianceSatisfied(db, competition, partyId))
      ? "compliance_incomplete"
      : eligibility === "allowed" ? null : eligibility === "not_allowed" ? "participation_not_allowed" : "eligibility_unverified";
    if (hold !== instruction.hold_reason) {
      await query(
        "UPDATE automatic_bid_instruction SET hold_reason = $2, updated_at = clock_timestamp() WHERE instruction_id = $1",
        [instructionId, hold],
        db,
      );
      await enqueueEvent(db, {
        eventType: hold ? "offer.autobid_suspended" : "offer.autobid_resumed",
        aggregateId: opportunityId,
        actorId: "system",
        payload: { opportunity_id: opportunityId, participant_party_id: partyId, reason: hold ?? instruction.hold_reason },
      });
    }
    if (hold) {
      await scheduleAutoCheck(db, opportunityId, instructionId, instruction.interval_seconds, clock);
      await finishJob(db, job, workerId);
      return;
    }

    const offers = await loadEffectiveOffers(db, opportunityId);
    const decision = decideAutoBid(
      competition.params,
      competition.scoring,
      offers,
      head.offerId,
      mustNumeric(instruction.limit_price),
    );

    if (decision.action === "stop") {
      await stop("exhausted", decision.reason, true);
    } else {
      if (decision.action === "submit") {
        // Price only: quantity and acceptance condition are carried over unchanged (§6.1).
        const terms: OfferTerms = { ...head.current, price: decision.price };
        const verdict = validateOffer(competition.params, head.current, terms);
        if (verdict.ok) {
          await writeAcceptedVersion(db, competition, head, partyId, terms, clock, {
            accountId: null,
            automatic: true,
            correlationId: null,
          });
        }
      }
      // §6.2: one submission at most per check; the next check is one interval later.
      await scheduleAutoCheck(db, opportunityId, instructionId, instruction.interval_seconds, clock);
    }
    await finishJob(db, job, workerId);
  });
}
