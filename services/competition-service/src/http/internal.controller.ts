import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from "@nestjs/swagger";
import { exitOffer } from "../competition/offers";
import { adminCompetitionDetail, adminListCompetitions } from "../competition/queries";
import { dbClock, loadCompetition, lockCompetition } from "../competition/store";
import { requireCommandPermission, requireMarketCommandCaller, requireOperatorId } from "../infra/admin-command";
import { query, withTransaction } from "../infra/db";
import { conflict, notFound, requireUuid } from "../infra/errors";
import { InvalidateOfferDto } from "./dto";

type HeaderBag = Record<string, string | string[] | undefined>;
const one = (headers: HeaderBag, name: string) => {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
};

/** Verifies the calling client, then the permission the Admin backend checked for the operator. */
async function authorize(headers: HeaderBag, command: string): Promise<string> {
  await requireMarketCommandCaller(one(headers, "authorization"));
  requireCommandPermission(command, one(headers, "x-admin-permission"));
  return requireOperatorId(one(headers, "x-admin-operator-id"));
}

/**
 * Internal Admin commands for competitions. The `/internal/marketplace` prefix is not a
 * Kong route, so these are reachable on the backend network only.
 *
 * `competition.view` and `offer.invalidate` have no approved permission key in rbac.md §15
 * and are therefore refused for every caller until the owner records one.
 */
@ApiTags("internal-marketplace")
@ApiBearerAuth("bearer")
@ApiHeader({ name: "x-admin-operator-id", required: true })
@ApiHeader({ name: "x-admin-permission", required: true })
@Controller("internal/marketplace/competitions")
export class InternalCompetitionsController {
  @Get()
  @ApiOperation({ summary: "Monitoring list (fail-closed: permission key OPEN)" })
  async list(
    @Headers() headers: HeaderBag,
    @Query("limit") limit?: string,
    @Query("cursor") cursor?: string,
    @Query("phase") phase?: string,
  ) {
    await authorize(headers, "competition.view");
    return adminListCompetitions({ limit, cursor, phase });
  }

  @Get(":id")
  @ApiOperation({ summary: "Monitoring detail (fail-closed: permission key OPEN)" })
  async detail(@Headers() headers: HeaderBag, @Param("id") id: string) {
    await authorize(headers, "competition.view");
    return adminCompetitionDetail(requireUuid(id, "id"));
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
    const operatorId = await authorize(headers, "offer.invalidate");
    const opportunityId = requireUuid(id, "id");
    requireUuid(offerId, "offerId");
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
