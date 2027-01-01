import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query } from "@nestjs/common";
import { requireTestParties } from "../infra/party-test-standing-port";
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from "@nestjs/swagger";
import { exitOffer } from "../competition/offers";
import { monitorCompetition, monitorCompetitions } from "../competition/queries";
import { dbClock, loadCompetition, lockCompetition } from "../competition/store";
import { headerValue as one, type HeaderBag } from "@hamsu/shared";
import { authorizeCommand } from "../infra/admin-command";
import { query, withTransaction } from "../infra/db";
import { conflict, notFound, requireUuid } from "../infra/errors";
import { InvalidateOfferDto } from "./dto";


/**
 * Internal Admin commands for competitions. The `/internal/marketplace` prefix is not a
 * Kong route, so these are reachable on the backend network only.
 *
 * The two reads need `competition:monitor` (D-192 item 1) and carry no participant data.
 * `offer.invalidate` is disabled for everybody, the Super Admin included (D-192 item 2).
 */
@ApiTags("internal-marketplace")
@ApiBearerAuth("bearer")
@ApiHeader({ name: "x-admin-operator-token", required: true, description: "Operator token from the Admin backend (D-161)" })
@ApiHeader({ name: "x-admin-permission", required: true })
@Controller("internal/marketplace/competitions")
export class InternalCompetitionsController {
  @Get()
  @ApiOperation({ summary: "Active competitions: status and time, no participant data (competition:monitor)" })
  async list(@Headers() headers: HeaderBag, @Query("limit") limit?: string, @Query("cursor") cursor?: string) {
    await authorizeCommand(headers, "competition.view", "read");
    return monitorCompetitions({ limit, cursor });
  }

  @Get(":id")
  @ApiOperation({ summary: "One active competition: status and time, no participant data (competition:monitor)" })
  async detail(@Headers() headers: HeaderBag, @Param("id") id: string) {
    await authorizeCommand(headers, "competition.view", "read");
    return monitorCompetition(requireUuid(id, "id"));
  }

  @Post(":id/offers/:offerId/invalidate")
  @HttpCode(200)
  @ApiOperation({
    summary: "Exceptional invalidation with reason and calculation impact (fail-closed: permission key OPEN)",
  })
  async invalidate(
    @Headers() headers: HeaderBag,
    @Param("id") id: string,
    @Param("offerId") offerId: string,
    @Body() body: InvalidateOfferDto,
  ) {
    const { operatorId } = await authorizeCommand(headers, "offer.invalidate", "sensitive");
    const opportunityId = requireUuid(id, "id");
    requireUuid(offerId, "offerId");
    // D-362: where only test accounts may act, an offer is invalidated only when identity reports its party and
    // the organizer as listed test accounts now. Asked before the competition is locked; neither party ever changes.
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
      const clock = await dbClock(db);
      await exitOffer(
        db, competition, offerId, rows[0].participant_party_id, "invalidated",
        JSON.stringify({ reason: body.reason, calculation_impact: body.calculationImpact }),
        `admin:${operatorId}`, clock, one(headers, "x-request-id") ?? null,
      );
      return { status: "invalidated", offerId, serverTime: clock.iso };
    });
  }
}
