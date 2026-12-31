import type { PoolClient } from "pg";
import { query, type Db } from "../infra/db";
import { enqueueEvent } from "../infra/outbox";
import { bumpLock, dbClock, loadCompetition, lockCompetition, type ClockFn } from "./store";

/**
 * Freeze of an active competition whose organizer's identity verification is revoked (Decisions
 * D-238 items 3 to 6, D-242 items 1 and 2, D-243, D-256).
 *
 * - Only revocation freezes. An expired passport alone does not (D-229: the published opportunity
 *   continues; D-238 is scoped to revocation).
 * - While frozen: no new offer, no revision, no withdrawal, no automatic bidding, no winner selection.
 *   Offers, rankings, prices and quantities stay exactly as they were. The end time is not moved.
 * - A clearance of the organizer never ends a freeze. Only an authorized resumption does (D-255),
 *   which is not part of this module.
 * - A frozen competition that reaches its original end is cancelled without winners (closure.ts).
 */
export const FREEZING_CAUSE = "verification_revoked";

export type FreezeRecordKind = "frozen" | "cancelled_at_end" | "end_deferred" | "end_deferral_lifted";

/** One line of the history of a competition under its organizer's restriction. Append-only. */
export async function recordFreezeStep(
  db: Db, opportunityId: string, kind: FreezeRecordKind, reason: string, occurredAt: string,
  basis: { revision?: number | null; causeSince?: string | null } = {},
): Promise<void> {
  await query(
    `INSERT INTO competition_freeze_record (opportunity_id, kind, reason, organizer_revision, cause_since, occurred_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [opportunityId, kind, reason, basis.revision ?? null, basis.causeSince ?? null, occurredAt], db);
}

/**
 * Freezes every active competition of the given organizers whose state in the copy states a
 * revocation. Called in the transaction that recorded that state, so the freeze and the state it
 * rests on are committed together. Each competition is frozen under its own lock, in one order, so
 * an offer being submitted is either applied before the freeze or refused by it.
 *
 * Active means: open, activated, and its end not reached. A competition that is not activated yet
 * is the published opportunity of D-238 items 1 and 2, which opportunity-service decides.
 * Returns the ids it froze.
 */
export async function freezeCompetitionsOf(db: PoolClient, organizerPartyIds: string[], clockFn: ClockFn = dbClock): Promise<string[]> {
  if (organizerPartyIds.length === 0) return [];
  const candidates = await query<{ opportunity_id: string; revision: string; since: string }>(
    `SELECT c.opportunity_id, r.revision::text AS revision, cause.item->>'since' AS since
       FROM competition_opportunity c
       JOIN party_restriction r ON r.party_id = c.organizer_party_id
       CROSS JOIN LATERAL jsonb_array_elements(r.causes) AS cause(item)
      WHERE c.organizer_party_id = ANY($1::uuid[]) AND cause.item->>'cause' = $2
        AND c.phase = 'open' AND c.activated_at IS NOT NULL AND c.frozen_at IS NULL
      ORDER BY c.opportunity_id`,
    [organizerPartyIds, FREEZING_CAUSE], db);
  const frozen: string[] = [];
  for (const candidate of candidates) {
    const opportunityId = candidate.opportunity_id;
    if (!(await lockCompetition(db, opportunityId))) continue;
    const competition = await loadCompetition(db, opportunityId);
    if (!competition || competition.phase !== "open" || !competition.activatedAt || competition.frozenAt) continue;
    const clock = await clockFn(db);
    // At or after the end nothing is left to freeze: the end job decides (closure.ts).
    if (clock.ms >= competition.endMs) continue;
    await query(
      `UPDATE competition_opportunity SET frozen_at = $2, freeze_cause = $3, updated_at = clock_timestamp() WHERE opportunity_id = $1`,
      [opportunityId, clock.iso, FREEZING_CAUSE], db);
    await recordFreezeStep(db, opportunityId, "frozen", FREEZING_CAUSE, clock.iso, { revision: Number(candidate.revision), causeSince: candidate.since });
    // The announcement names neither the organizer nor the identity problem (D-017; MasterAgent's note on D-242).
    await enqueueEvent(db, {
      eventType: "competition.frozen",
      aggregateId: opportunityId,
      actorId: "system",
      payload: { opportunity_id: opportunityId, frozen_at: clock.iso, end_time: competition.endTime.toISOString() },
    });
    // The state a reader holds is no longer current: the version of the competition moves with the freeze.
    await bumpLock(db, opportunityId);
    frozen.push(opportunityId);
  }
  return frozen;
}
