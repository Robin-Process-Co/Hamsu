import { Frac, fromNumeric, mustNumeric } from "../domain/decimal";
import { evaluate, type Evaluation, type ScoringOffer, type ScoringParams } from "../domain/scoring";
import type { CompetitionParams } from "../domain/validation";
import type { AllocationConditions, RankedOffer } from "../domain/allocation";
import { fullOfferAllocation } from "@hamsu/shared";
import { query, type Db } from "../infra/db";

export type Competition = {
  opportunityId: string;
  organizerPartyId: string;
  transactionCurrency: string;
  /** Display labels copied at publication. Never an input to validation, scoring or allocation. */
  title: string | null;
  priceUnit: string | null;
  quantityUnit: string | null;
  params: CompetitionParams;
  scoring: ScoringParams;
  conditions: AllocationConditions;
  automaticExtensionEnabled: boolean;
  isRemainder: boolean;
  /** Decision D-148: offers need the participant's compliance to be complete. */
  participantComplianceRequired: boolean;
  startMs: bigint;
  endMs: bigint;
  startTime: Date;
  endTime: Date;
  withdrawalDeadlineMs: bigint | null;
  ruleVersion: string;
  /** TD-014: the time stated by `opportunity.activated`; null until it arrives. Nothing is admitted before. */
  activatedAt: Date | null;
  phase: "open" | "closed" | "cancelled";
  outcome: "allocating" | "closed_allocated" | "closed_no_winner" | null;
  outcomeReason: string | null;
  /** Set while the competition is frozen for its organizer's revoked identity verification (freeze.ts). */
  frozenAt: Date | null;
  /** Since when the end waits because the organizer's restriction is not known; the end time is unchanged. */
  endDeferredAt: Date | null;
  endDeferralReason: string | null;
  finalizationHoldReason: string | null;
  remainderRequestedQuantity: Frac | null;
  /** Decision D-155: fee conditions bound at publication; null only for a record without them. */
  feeConditions: FeeConditions | null;
};

export type FeeConditions = {
  tariffModel: "fixed" | "tiered";
  fixedPercent: string | null;
  /** Bound Tiered window and schedule (D-155, D-166, D-170); null when the bound model is Fixed. */
  tieredWindowDays: number | null;
  tieredSchedule: Array<{ upTo: string | null; percent: string }> | null;
  /** The confirmation window of Decisions D-038 and D-291, in hours from the announcement. */
  responseDeadlineHours: string;
  /** Payment period of a fee debt (D-033, D-289) as announced; null when the opportunity announced none. */
  paymentDeadlineHours: string | null;
  configVersionId: string;
};

/** Reads the bound conditions as stored. Anything unreadable counts as not bound, so the allocation is held. */
function feeConditionsOf(value: unknown, versionId: unknown): FeeConditions | null {
  const c = value as Partial<FeeConditions> | null;
  if (!c || typeof versionId !== "string" || (c.tariffModel !== "fixed" && c.tariffModel !== "tiered")) return null;
  if (typeof c.responseDeadlineHours !== "string") return null;
  return {
    tariffModel: c.tariffModel,
    fixedPercent: typeof c.fixedPercent === "string" ? c.fixedPercent : null,
    tieredWindowDays: typeof c.tieredWindowDays === "number" && Number.isInteger(c.tieredWindowDays) ? c.tieredWindowDays : null,
    tieredSchedule: Array.isArray(c.tieredSchedule) ? c.tieredSchedule : null,
    responseDeadlineHours: c.responseDeadlineHours,
    paymentDeadlineHours: typeof c.paymentDeadlineHours === "string" ? c.paymentDeadlineHours : null,
    configVersionId: versionId,
  };
}

export type Clock = { ms: bigint; iso: string };

/** Server time at millisecond precision (competition-rules.md §4.5). The browser is never the authority. */
export type ClockFn = (db: Db) => Promise<Clock>;

export const dbClock: ClockFn = async (db) => {
  const rows = await query<{ ms: string; iso: string }>(
    `SELECT (extract(epoch FROM t) * 1000)::bigint::text AS ms,
            to_char(t AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS iso
       FROM (SELECT date_trunc('milliseconds', clock_timestamp()) AS t) s`,
    [],
    db,
  );
  return { ms: BigInt(rows[0].ms), iso: rows[0].iso };
};

/** `[start_time, end_time)`: inclusive start (D-015), exclusive end (D-014). */
export function isWithinWindow(nowMs: bigint, startMs: bigint, endMs: bigint): boolean {
  return nowMs >= startMs && nowMs < endMs;
}

/**
 * Takes the competition-local lock for this opportunity (Decision D-061). Every offer,
 * automatic check, withdrawal, closure and allocation step for one opportunity runs
 * under this row lock, so they are applied one after another.
 */
/**
 * One lock per organizer, held to the end of the transaction. The recording of a restriction of a
 * party and the activation of a competition of that party both take it before any competition
 * lock, so one of them sees the other's committed change: an active competition of a revoked
 * organizer cannot be left unfrozen between them (Decision D-238 item 3). Order everywhere:
 * organizers first, in ascending id, then competitions.
 */
export async function lockOrganizers(db: Db, partyIds: string[]): Promise<void> {
  for (const partyId of [...new Set(partyIds)].sort()) {
    await query("SELECT pg_advisory_xact_lock(hashtextextended('competition-organizer:' || $1::uuid::text, 0))", [partyId], db);
  }
}

export async function lockCompetition(db: Db, opportunityId: string): Promise<boolean> {
  const rows = await query(
    "SELECT opportunity_id FROM competition_lock WHERE opportunity_id = $1 FOR UPDATE",
    [opportunityId],
    db,
  );
  return rows.length === 1;
}

/**
 * Whether the participant may offer as far as compliance goes. An opportunity that asks for
 * nothing always passes; otherwise only a recorded `complete` does (fail closed).
 */
export async function complianceSatisfied(db: Db, competition: Competition, partyId: string | null): Promise<boolean> {
  if (!competition.participantComplianceRequired) return true;
  const rows = await query<{ complete: boolean }>(
    "SELECT complete FROM participant_compliance WHERE opportunity_id = $1 AND party_id = $2",
    [competition.opportunityId, partyId],
    db,
  );
  return rows[0]?.complete === true;
}

export async function bumpLock(db: Db, opportunityId: string): Promise<void> {
  await query(
    "UPDATE competition_lock SET lock_version = lock_version + 1, updated_at = clock_timestamp() WHERE opportunity_id = $1",
    [opportunityId],
    db,
  );
  // Delivered to listeners only when the transaction commits.
  await query("SELECT pg_notify('competition_ranking', $1::text)", [opportunityId], db);
}

type CompetitionRow = Record<string, string | number | boolean | Date | null>;

export async function loadCompetition(db: Db, opportunityId: string): Promise<Competition | null> {
  const rows = await query<CompetitionRow>(
    `SELECT co.*,
            (extract(epoch FROM co.start_time) * 1000)::bigint::text AS start_ms,
            (extract(epoch FROM co.end_time) * 1000)::bigint::text AS end_ms,
            (extract(epoch FROM co.withdrawal_deadline) * 1000)::bigint::text AS withdrawal_ms
       FROM competition_opportunity co WHERE co.opportunity_id = $1`,
    [opportunityId],
    db,
  );
  const r = rows[0];
  if (!r) return null;
  const num = (key: string) => mustNumeric(r[key] as string);
  const optional = (key: string) => fromNumeric(r[key] as string | null);
  const mode = r.competition_mode as "auction" | "tender";
  const qcap = num("qcap");
  return {
    opportunityId: r.opportunity_id as string,
    organizerPartyId: r.organizer_party_id as string,
    transactionCurrency: r.transaction_currency as string,
    title: (r.title as string | null) ?? null,
    priceUnit: (r.price_unit as string | null) ?? null,
    quantityUnit: (r.quantity_unit as string | null) ?? null,
    params: {
      mode,
      divisible: r.divisible as boolean,
      basePrice: num("base_price"),
      priceStep: num("price_step"),
      maxPriceStep: optional("max_price_step"),
      qcap,
      qmin: num("qmin"),
      quantityStep: num("quantity_step"),
      fullOfferOnly: fullOfferAllocation(r.rule_version as string),
    },
    scoring: { mode, qcap, priceWeight: num("price_weight"), quantityWeight: num("quantity_weight") },
    conditions: {
      divisible: r.divisible as boolean,
      qcap,
      minAllocationQuantity: optional("min_allocation_quantity"),
      minTotalAllocation: optional("min_total_allocation"),
      maxWinnerCount: (r.max_winner_count as number | null) ?? null,
      fullCompletionRequired: r.full_completion_required as boolean,
      fullOfferOnly: fullOfferAllocation(r.rule_version as string),
    },
    automaticExtensionEnabled: r.automatic_extension_enabled as boolean,
    isRemainder: r.is_remainder as boolean,
    participantComplianceRequired: r.participant_compliance_required === true,
    startMs: BigInt(r.start_ms as string),
    endMs: BigInt(r.end_ms as string),
    startTime: r.start_time as Date,
    endTime: r.end_time as Date,
    withdrawalDeadlineMs: r.withdrawal_ms ? BigInt(r.withdrawal_ms as string) : null,
    ruleVersion: r.rule_version as string,
    activatedAt: (r.activated_at as Date | null) ?? null,
    phase: r.phase as Competition["phase"],
    outcome: (r.outcome as Competition["outcome"]) ?? null,
    outcomeReason: (r.outcome_reason as string | null) ?? null,
    frozenAt: (r.frozen_at as Date | null) ?? null,
    endDeferredAt: (r.end_deferred_at as Date | null) ?? null,
    endDeferralReason: (r.end_deferral_reason as string | null) ?? null,
    finalizationHoldReason: (r.finalization_hold_reason as string | null) ?? null,
    remainderRequestedQuantity: optional("remainder_requested_quantity"),
    feeConditions: feeConditionsOf(r.fee_conditions, r.fee_config_version_id),
  };
}

export type EffectiveOffer = ScoringOffer & {
  offerVersionId: string;
  versionNo: number;
  participantPartyId: string;
  allOrNothing: boolean;
  minAcceptableQuantity: Frac | null;
  alias: string;
};

/** Effective valid offers: active heads with their current accepted version (§9.1). */
export async function loadEffectiveOffers(db: Db, opportunityId: string): Promise<EffectiveOffer[]> {
  const rows = await query<{
    offer_id: string;
    offer_version_id: string;
    version_no: number;
    participant_party_id: string;
    unit_price: string;
    quantity: string;
    all_or_nothing: boolean;
    min_acceptable_quantity: string | null;
    submission_ms: string;
    registration_number: string;
    anonymous_alias: string;
  }>(
    `SELECT o.offer_id, v.offer_version_id, v.version_no, o.participant_party_id,
            v.unit_price::text, v.quantity::text, v.all_or_nothing, v.min_acceptable_quantity::text,
            (extract(epoch FROM v.submission_time) * 1000)::bigint::text AS submission_ms,
            v.registration_number::text, a.anonymous_alias
       FROM offer o
       JOIN offer_version v ON v.offer_version_id = o.current_offer_version_id
       JOIN opportunity_participant_alias a
         ON a.opportunity_id = o.opportunity_id AND a.participant_party_id = o.participant_party_id
      WHERE o.opportunity_id = $1 AND o.status = 'active'`,
    [opportunityId],
    db,
  );
  return rows.map((r) => ({
    offerId: r.offer_id,
    offerVersionId: r.offer_version_id,
    versionNo: r.version_no,
    participantPartyId: r.participant_party_id,
    price: mustNumeric(r.unit_price),
    quantity: mustNumeric(r.quantity),
    allOrNothing: r.all_or_nothing,
    minAcceptableQuantity: fromNumeric(r.min_acceptable_quantity),
    submissionMs: BigInt(r.submission_ms),
    registrationNumber: BigInt(r.registration_number),
    alias: r.anonymous_alias,
  }));
}

/** Places kept in the stored display projection of a score. Not used for ranking (§10.5). */
const SCORE_DISPLAY_PLACES = 12;

/**
 * Recomputes scores from the effective set and rewrites `ranking_entry` (§9.2, D-106).
 * Rank comes from exact fractions; the NUMERIC columns are a display projection and the
 * exact values are kept beside them.
 */
export async function recomputeRanking(
  db: Db,
  competition: Competition,
): Promise<{ evaluation: Evaluation; offers: EffectiveOffer[] }> {
  const offers = await loadEffectiveOffers(db, competition.opportunityId);
  const evaluation = evaluate(competition.scoring, offers);
  const byId = new Map(offers.map((offer) => [offer.offerId, offer]));
  await query("DELETE FROM ranking_entry WHERE opportunity_id = $1", [competition.opportunityId], db);
  for (const entry of evaluation.ranked) {
    const offer = byId.get(entry.offerId)!;
    await query(
      `INSERT INTO ranking_entry
         (opportunity_id, offer_id, offer_version_id, participant_party_id, anonymous_alias, rank_position,
          score_total, score_price, score_quantity, score_components_json, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, clock_timestamp())`,
      [
        competition.opportunityId,
        offer.offerId,
        offer.offerVersionId,
        offer.participantPartyId,
        offer.alias,
        entry.rank,
        entry.finalScore.toFixedTruncated(SCORE_DISPLAY_PLACES),
        entry.priceScore.toFixedTruncated(SCORE_DISPLAY_PLACES),
        entry.quantityScore.toFixedTruncated(SCORE_DISPLAY_PLACES),
        JSON.stringify({
          exact: {
            final: entry.finalScore.toRatio(),
            price: entry.priceScore.toRatio(),
            quantity: entry.quantityScore.toRatio(),
          },
          pmin: evaluation.pmin?.toDecimal() ?? null,
          pmax: evaluation.pmax?.toDecimal() ?? null,
          qcap: competition.scoring.qcap.toDecimal(),
          wp: competition.scoring.priceWeight.toDecimal(),
          wq: competition.scoring.quantityWeight.toDecimal(),
          submission_ms: offer.submissionMs.toString(),
          registration_number: offer.registrationNumber.toString(),
        }),
      ],
      db,
    );
  }
  return { evaluation, offers };
}

export function toRankedOffers(evaluation: Evaluation, offers: EffectiveOffer[]): RankedOffer[] {
  const byId = new Map(offers.map((offer) => [offer.offerId, offer]));
  return evaluation.ranked.map((entry) => {
    const offer = byId.get(entry.offerId)!;
    return {
      offerId: entry.offerId,
      rank: entry.rank,
      quantity: offer.quantity,
      price: offer.price,
      allOrNothing: offer.allOrNothing,
      minAcceptableQuantity: offer.minAcceptableQuantity,
    };
  });
}
