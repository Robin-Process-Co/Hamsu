import { randomUUID } from "crypto";
import type { PoolClient } from "pg";
import { mustNumeric, parseDecimal } from "../domain/decimal";
import { validateOffer, type OfferTerms } from "../domain/validation";
import { query, withTransaction } from "../infra/db";
import { conflict, forbidden, notFound, unprocessable } from "../infra/errors";
import type { Actor } from "../infra/identity";
import { cancelPendingJobs, scheduleJob } from "../infra/jobs";
import { enqueueEvent } from "../infra/outbox";
import type { StoredResponse } from "../infra/idempotency";
import {
  bumpLock,
  dbClock,
  isWithinWindow,
  complianceSatisfied,
  loadCompetition,
  lockCompetition,
  recomputeRanking,
  type Clock,
  type ClockFn,
  type Competition,
} from "./store";

export const AUTOBID_JOB = "autobid_check";

export type OfferInput = {
  opportunityId: string;
  unitPrice: unknown;
  quantity: unknown;
  allOrNothing?: unknown;
  minAcceptableQuantity?: unknown;
  /** Opportunity-specific acceptance of the published rules (state-machines.md §12.1). */
  acceptedRuleVersion: unknown;
};

type CurrentVersion = OfferTerms & { offerVersionId: string; versionNo: number };

type OfferHead = {
  offerId: string;
  status: "active" | "withdrawn" | "invalidated";
  current: CurrentVersion | null;
};

export async function loadOfferHead(
  db: PoolClient,
  opportunityId: string,
  partyId: string,
): Promise<OfferHead | null> {
  const rows = await query<{
    offer_id: string;
    status: OfferHead["status"];
    offer_version_id: string | null;
    version_no: number | null;
    unit_price: string | null;
    quantity: string | null;
    all_or_nothing: boolean | null;
    min_acceptable_quantity: string | null;
  }>(
    `SELECT o.offer_id, o.status, v.offer_version_id, v.version_no, v.unit_price::text, v.quantity::text,
            v.all_or_nothing, v.min_acceptable_quantity::text
       FROM offer o LEFT JOIN offer_version v ON v.offer_version_id = o.current_offer_version_id
      WHERE o.opportunity_id = $1 AND o.participant_party_id = $2`,
    [opportunityId, partyId],
    db,
  );
  const r = rows[0];
  if (!r) return null;
  return {
    offerId: r.offer_id,
    status: r.status,
    current: r.offer_version_id
      ? {
          offerVersionId: r.offer_version_id,
          versionNo: r.version_no!,
          price: mustNumeric(r.unit_price!),
          quantity: mustNumeric(r.quantity!),
          allOrNothing: r.all_or_nothing!,
          minAcceptableQuantity: r.min_acceptable_quantity ? mustNumeric(r.min_acceptable_quantity) : null,
        }
      : null,
  };
}


/**
 * Records a rejected submission as evidence. Nothing else is written: the offer head, its
 * effective version, that version's submission time and registration number, and every
 * ranking row stay exactly as they were (competition-rules.md §5.6).
 */
async function recordRejection(
  db: PoolClient,
  competitionId: string,
  actor: { partyId: string; accountId: string | null; correlationId: string | null },
  offerId: string | null,
  attempted: { price: string | null; quantity: string | null },
  code: string,
  clock: Clock,
  automatic: boolean,
): Promise<StoredResponse> {
  await query(
    `INSERT INTO offer_submission_rejection
       (rejection_id, opportunity_id, participant_party_id, offer_id, attempted_unit_price, attempted_quantity,
        reason_code, is_automatic, submitted_by_account_id, submission_time)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      randomUUID(), competitionId, actor.partyId, offerId, attempted.price, attempted.quantity,
      code, automatic, actor.accountId, clock.iso,
    ],
    db,
  );
  await enqueueEvent(db, {
    eventType: "offer.rejected",
    aggregateId: competitionId,
    actorId: automatic ? "system" : actor.accountId,
    correlationId: actor.correlationId,
    payload: { opportunity_id: competitionId, offer_id: offerId, reason_code: code, is_automatic: automatic },
  });
  return {
    status: 422,
    body: { code: "OFFER_REJECTED", reason: code, message: "The offer was not accepted", serverTime: clock.iso },
  };
}

async function ensureAlias(db: PoolClient, opportunityId: string, partyId: string): Promise<string> {
  const existing = await query<{ anonymous_alias: string }>(
    "SELECT anonymous_alias FROM opportunity_participant_alias WHERE opportunity_id = $1 AND participant_party_id = $2",
    [opportunityId, partyId],
    db,
  );
  if (existing[0]) return existing[0].anonymous_alias;
  // Assigned under the competition lock, so the ordinal is unique for this opportunity.
  // It is unrelated to any account or party identifier and is not reused elsewhere (D-113).
  const count = await query<{ n: string }>(
    "SELECT count(*)::text AS n FROM opportunity_participant_alias WHERE opportunity_id = $1",
    [opportunityId],
    db,
  );
  const alias = `P-${String(Number(count[0].n) + 1).padStart(3, "0")}`;
  await query(
    `INSERT INTO opportunity_participant_alias (opportunity_id, participant_party_id, anonymous_alias, created_at)
     VALUES ($1, $2, $3, clock_timestamp())`,
    [opportunityId, partyId, alias],
    db,
  );
  return alias;
}

export type AcceptedVersion = {
  offerId: string;
  offerVersionId: string;
  versionNo: number;
  registrationNumber: string;
  rank: number;
  alias: string;
};

/**
 * Writes an accepted version and re-ranks, inside the caller's transaction and under the
 * competition lock. Used by manual submissions and by automatic bidding alike, so both
 * get a new submission time and registration number in the same way (§5.6, §6.5).
 */
export async function writeAcceptedVersion(
  db: PoolClient,
  competition: Competition,
  head: OfferHead | null,
  partyId: string,
  terms: OfferTerms,
  clock: Clock,
  meta: { accountId: string | null; automatic: boolean; correlationId: string | null },
): Promise<AcceptedVersion> {
  const alias = await ensureAlias(db, competition.opportunityId, partyId);
  let offerId = head?.offerId;
  if (!offerId) {
    offerId = randomUUID();
    await query(
      `INSERT INTO offer (offer_id, opportunity_id, participant_party_id, status, created_at, updated_at)
       VALUES ($1, $2, $3, 'active', clock_timestamp(), clock_timestamp())`,
      [offerId, competition.opportunityId, partyId],
      db,
    );
  }
  const versionNo = (head?.current?.versionNo ?? 0) + 1;
  const versionId = randomUUID();
  const inserted = await query<{ registration_number: string }>(
    `INSERT INTO offer_version
       (offer_version_id, offer_id, version_no, unit_price, quantity, min_acceptable_quantity, all_or_nothing,
        submission_time, registration_number, submitted_by_account_id, is_automatic, accepted, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, nextval('offer_registration_seq'), $9, $10, TRUE, clock_timestamp())
     RETURNING registration_number::text`,
    [
      versionId, offerId, versionNo, terms.price.toDecimal(), terms.quantity.toDecimal(),
      terms.minAcceptableQuantity?.toDecimal() ?? null, terms.allOrNothing, clock.iso,
      meta.accountId, meta.automatic,
    ],
    db,
  );
  await query(
    "UPDATE offer SET current_offer_version_id = $2, updated_at = clock_timestamp() WHERE offer_id = $1",
    [offerId, versionId],
    db,
  );
  const { evaluation } = await recomputeRanking(db, competition);
  const rank = evaluation.ranked.find((entry) => entry.offerId === offerId)!.rank;
  await enqueueEvent(db, {
    eventType: versionNo === 1 ? "offer.submitted" : "offer.revised",
    aggregateId: competition.opportunityId,
    actorId: meta.automatic ? "system" : meta.accountId,
    anonymousAlias: alias,
    correlationId: meta.correlationId,
    payload: {
      opportunity_id: competition.opportunityId,
      offer_id: offerId,
      offer_version_id: versionId,
      version_no: versionNo,
      registration_number: inserted[0].registration_number,
      submission_time: clock.iso,
      unit_price: terms.price.toDecimal(),
      quantity: terms.quantity.toDecimal(),
      is_automatic: meta.automatic,
      rule_version: competition.ruleVersion,
    },
  });
  await bumpLock(db, competition.opportunityId);
  return {
    offerId,
    offerVersionId: versionId,
    versionNo,
    registrationNumber: inserted[0].registration_number,
    rank,
    alias,
  };
}

/**
 * Manual offer submission or revision.
 *
 * One PostgreSQL transaction under the competition lock: window check on server time,
 * validation, version write, scoring and ranking (architecture.md §4.1, Decision D-061).
 * Concurrent submissions for one opportunity are therefore applied strictly one by one.
 *
 * Returns a response object (accepted or rejected) so the idempotency layer can replay it.
 * Authorization failures throw instead; they are not offer rejections.
 */
export async function submitOffer(
  actor: Actor,
  input: OfferInput,
  clockFn: ClockFn = dbClock,
): Promise<StoredResponse> {
  return withTransaction(async (db) => {
    if (!(await lockCompetition(db, input.opportunityId))) throw notFound("Competition not found");
    const competition = await loadCompetition(db, input.opportunityId);
    if (!competition) throw notFound("Competition not found");
    // Decision D-155: without bound fee conditions no allocation can ever be formed, so the
    // competition takes no offers. Nothing is recorded against the participant.
    if (!competition.feeConditions) {
      throw conflict("FEE_CONDITIONS_NOT_BOUND", "This competition is restricted and does not accept offers");
    }

    // competition-rules.md §2.5: an actor is never organizer and participant of one opportunity.
    if (actor.partyId === competition.organizerPartyId) {
      throw forbidden("ORGANIZER_CANNOT_PARTICIPATE", "The organizer cannot submit an offer on its own opportunity");
    }
    if (input.acceptedRuleVersion !== competition.ruleVersion) {
      throw unprocessable("RULES_NOT_ACCEPTED", "The published competition rules must be accepted", {
        ruleVersion: competition.ruleVersion,
      });
    }

    const clock = await clockFn(db);
    const head = await loadOfferHead(db, competition.opportunityId, actor.partyId);
    const attempted = {
      price: typeof input.unitPrice === "string" ? input.unitPrice.slice(0, 64) : null,
      quantity: typeof input.quantity === "string" ? input.quantity.slice(0, 64) : null,
    };
    const rejectWith = (code: string) =>
      recordRejection(db, competition.opportunityId, actor, head?.offerId ?? null, attempted, code, clock, false);

    if (competition.phase !== "open" || !isWithinWindow(clock.ms, competition.startMs, competition.endMs)) {
      return rejectWith(clock.ms < competition.startMs ? "WINDOW_NOT_OPEN" : "WINDOW_CLOSED");
    }
    // TD-014: the scheduled activation in opportunity-service is the only commencement. Inside the
    // window by this service's clock, but not activated, the competition has not begun.
    if (!competition.activatedAt) return rejectWith("WINDOW_NOT_OPEN");
    // Decisions D-238 item 3 and D-242 item 2: a frozen competition takes no offer and no revision.
    if (competition.frozenAt) return rejectWith("COMPETITION_FROZEN");
    if (head && head.status !== "active") return rejectWith("OFFER_NOT_ACTIVE");
    // Decision D-148: required participant declarations and clean documents come first.
    if (!(await complianceSatisfied(db, competition, actor.partyId))) return rejectWith("COMPLIANCE_INCOMPLETE");

    const price = parseDecimal(input.unitPrice);
    const quantity = parseDecimal(input.quantity);
    if (!price) return rejectWith("PRICE_INVALID");
    if (!quantity) return rejectWith("QUANTITY_INVALID");

    const previous = head?.current ?? null;
    let allOrNothing = previous?.allOrNothing ?? false;
    let minAcceptable = previous?.minAcceptableQuantity ?? null;
    if (competition.params.fullOfferOnly) {
      // D-245: the two participant controls are obsolete under this rule version. A request that still
      // asks for a partial quantity is refused, not silently turned into a whole-quantity offer.
      if (input.allOrNothing === false || (input.minAcceptableQuantity !== undefined && input.minAcceptableQuantity !== null)) {
        return rejectWith("PARTIAL_ACCEPTANCE_NOT_ALLOWED");
      }
      if (input.allOrNothing !== undefined && typeof input.allOrNothing !== "boolean") return rejectWith("ACCEPTANCE_CONDITION_INVALID");
      allOrNothing = true;
      minAcceptable = null;
    } else if (input.allOrNothing !== undefined || input.minAcceptableQuantity !== undefined) {
      if (input.allOrNothing !== undefined && typeof input.allOrNothing !== "boolean") {
        return rejectWith("ACCEPTANCE_CONDITION_INVALID");
      }
      allOrNothing = input.allOrNothing === true;
      minAcceptable = null;
      if (input.minAcceptableQuantity !== undefined && input.minAcceptableQuantity !== null) {
        minAcceptable = parseDecimal(input.minAcceptableQuantity);
        if (!minAcceptable) return rejectWith("ACCEPTANCE_CONDITION_INVALID");
      }
    }
    const terms: OfferTerms = { price, quantity, allOrNothing, minAcceptableQuantity: minAcceptable };

    const verdict = validateOffer(competition.params, previous, terms);
    if (!verdict.ok) return rejectWith(verdict.code);

    const accepted = await writeAcceptedVersion(db, competition, head, actor.partyId, terms, clock, {
      accountId: actor.accountId,
      automatic: false,
      correlationId: actor.correlationId,
    });

    // §6.2: with automatic bidding configured first, the first check runs one interval
    // after the initial offer is accepted.
    if (accepted.versionNo === 1) await scheduleFirstAutoCheck(db, competition, actor.partyId, clock);

    return {
      status: accepted.versionNo === 1 ? 201 : 200,
      body: {
        status: "accepted",
        offerId: accepted.offerId,
        versionNo: accepted.versionNo,
        registrationNumber: accepted.registrationNumber,
        submissionTime: clock.iso,
        unitPrice: terms.price.toDecimal(),
        quantity: terms.quantity.toDecimal(),
        rank: accepted.rank,
        alias: accepted.alias,
        serverTime: clock.iso,
      },
    };
  });
}

async function scheduleFirstAutoCheck(
  db: PoolClient,
  competition: Competition,
  partyId: string,
  clock: Clock,
): Promise<void> {
  const rows = await query<{ instruction_id: string; interval_seconds: number }>(
    `SELECT instruction_id, interval_seconds FROM automatic_bid_instruction
      WHERE opportunity_id = $1 AND participant_party_id = $2 AND status = 'active' AND next_check_at IS NULL
      FOR UPDATE`,
    [competition.opportunityId, partyId],
    db,
  );
  if (rows[0]) await scheduleAutoCheck(db, competition.opportunityId, rows[0].instruction_id, rows[0].interval_seconds, clock);
}

/**
 * Schedules the next check one interval after `clock` (Decision D-004), replacing any
 * check that has not entered processing. The queue-entry number orders checks that become
 * due at the same instant (§6.7).
 */
export async function scheduleAutoCheck(
  db: PoolClient,
  opportunityId: string,
  instructionId: string,
  intervalSeconds: number,
  clock: Clock,
): Promise<void> {
  await cancelPendingJobs(db, AUTOBID_JOB, opportunityId, { instruction_id: instructionId });
  const next = new Date(Number(clock.ms) + intervalSeconds * 1000).toISOString();
  const entry = await query<{ n: string }>("SELECT nextval('autobid_queue_entry_seq')::text AS n", [], db);
  await query(
    "UPDATE automatic_bid_instruction SET next_check_at = $2, updated_at = clock_timestamp() WHERE instruction_id = $1",
    [instructionId, next],
    db,
  );
  await scheduleJob(db, {
    jobType: AUTOBID_JOB,
    aggregateId: opportunityId,
    payload: { instruction_id: instructionId, queue_entry_no: entry[0].n, scheduled_for: next },
    runAt: next,
  });
}

/** Stops every automatic instruction of a participant without touching its offer (§6.6). */
export async function stopInstructions(
  db: PoolClient,
  opportunityId: string,
  partyId: string | null,
  status: "stopped" | "exhausted",
  reason: string,
): Promise<void> {
  const rows = await query<{ instruction_id: string }>(
    `UPDATE automatic_bid_instruction
        SET status = $3, enabled = FALSE, next_check_at = NULL, stop_reason = $4, updated_at = clock_timestamp()
      WHERE opportunity_id = $1 AND status = 'active' AND ($2::uuid IS NULL OR participant_party_id = $2)
      RETURNING instruction_id`,
    [opportunityId, partyId, status, reason],
    db,
  );
  for (const row of rows) {
    await cancelPendingJobs(db, AUTOBID_JOB, opportunityId, { instruction_id: row.instruction_id });
  }
}

/**
 * Penalty-free withdrawal inside the window announced before the competition (§15.1).
 * History is kept, the offer leaves the effective set and ranking is recalculated (§9.2).
 * No window was announced when `withdrawal_deadline` is empty; withdrawal is then unavailable.
 */
export async function withdrawOffer(actor: Actor, opportunityId: string, clockFn: ClockFn = dbClock): Promise<StoredResponse> {
  return withTransaction(async (db) => {
    if (!(await lockCompetition(db, opportunityId))) throw notFound("Competition not found");
    const competition = (await loadCompetition(db, opportunityId))!;
    const head = await loadOfferHead(db, opportunityId, actor.partyId);
    if (!head || head.status !== "active" || !head.current) throw notFound("No active offer");
    const clock = await clockFn(db);
    // A withdrawal changes the ranking, which a freeze preserves as it was (D-238 item 4).
    if (competition.frozenAt) throw conflict("COMPETITION_FROZEN", "The competition is paused; offers cannot be changed now");
    if (
      competition.phase !== "open" || competition.withdrawalDeadlineMs === null ||
      clock.ms >= competition.withdrawalDeadlineMs
    ) {
      throw conflict("WITHDRAWAL_WINDOW_CLOSED", "Withdrawal is not available for this offer now");
    }
    await exitOffer(db, competition, head.offerId, actor.partyId, "withdrawn", "participant_withdrawal", actor.accountId, clock, actor.correlationId);
    return { status: 200, body: { status: "withdrawn", offerId: head.offerId, serverTime: clock.iso } };
  });
}

/** Removes an offer from the effective set (withdrawal or authorized exceptional invalidation, §15). */
export async function exitOffer(
  db: PoolClient,
  competition: Competition,
  offerId: string,
  partyId: string,
  status: "withdrawn" | "invalidated",
  reason: string,
  actorId: string,
  clock: Clock,
  correlationId: string | null,
): Promise<void> {
  await query(
    `UPDATE offer SET status = $2, exit_reason = $3, exited_at = $4, exited_by_actor_id = $5, updated_at = clock_timestamp()
      WHERE offer_id = $1 AND status = 'active'`,
    [offerId, status, reason, clock.iso, actorId],
    db,
  );
  await stopInstructions(db, competition.opportunityId, partyId, "stopped", `offer_${status}`);
  await recomputeRanking(db, competition);
  await enqueueEvent(db, {
    eventType: status === "withdrawn" ? "offer.withdrawn" : "offer.invalidated",
    aggregateId: competition.opportunityId,
    actorId,
    correlationId,
    // The party is named for the notice to that party only (T14 contracts, note 4).
    payload: { opportunity_id: competition.opportunityId, offer_id: offerId, participant_party_id: partyId, reason, exited_at: clock.iso },
  });
  await bumpLock(db, competition.opportunityId);
}
