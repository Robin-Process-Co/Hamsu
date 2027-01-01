import { query, withTransaction } from "../infra/db";
import { conflict, notFound } from "../infra/errors";
import { requireTestParties } from "../infra/party-test-standing-port";
import { exitOffer } from "./offers";
import { dbClock, loadCompetition, lockCompetition, type ClockFn } from "./store";

/**
 * Exceptional invalidation of an offer by an operator (competition-rules.md §15.2). The caller must
 * have authorized the command; the only HTTP path is `InternalCompetitionsController`.
 *
 * D-362: where only test accounts may act, an offer is invalidated only when identity reports its
 * party and the organizer as listed test accounts now. Asked before the competition is locked;
 * neither party of an offer ever changes. An offer that does not exist is answered as such inside.
 */
export async function invalidateOffer(
  operatorId: string, opportunityId: string, offerId: string, input: { reason: string; calculationImpact: string }, requestId: string | null,
  clockFn: ClockFn = dbClock,
) {
  const parties = await query<{ participant_party_id: string; organizer_party_id: string }>(
    `SELECT o.participant_party_id, c.organizer_party_id FROM offer o JOIN competition_opportunity c ON c.opportunity_id = o.opportunity_id
      WHERE o.offer_id = $1 AND o.opportunity_id = $2`,
    [offerId, opportunityId],
  );
  if (parties[0]) await requireTestParties([parties[0].participant_party_id, parties[0].organizer_party_id]);
  return withTransaction(async (db) => {
    if (!(await lockCompetition(db, opportunityId))) throw notFound("Competition not found");
    const competition = (await loadCompetition(db, opportunityId))!;
    const rows = await query<{ participant_party_id: string; status: string }>(
      "SELECT participant_party_id, status FROM offer WHERE offer_id = $1 AND opportunity_id = $2",
      [offerId, opportunityId],
      db,
    );
    if (!rows[0]) throw notFound("Offer not found");
    if (rows[0].status !== "active") throw conflict("OFFER_NOT_ACTIVE", "The offer is no longer in the competition");
    // After the end the closed ranking is evidence; changing it needs the post-selection procedure (§15.3).
    if (competition.phase !== "open") throw conflict("COMPETITION_NOT_OPEN", "The competition is not open");
    const clock = await clockFn(db);
    await exitOffer(
      db, competition, offerId, rows[0].participant_party_id, "invalidated",
      JSON.stringify({ reason: input.reason, calculation_impact: input.calculationImpact }),
      `admin:${operatorId}`, clock, requestId,
    );
    return { status: "invalidated" as const, offerId, serverTime: clock.iso };
  });
}
