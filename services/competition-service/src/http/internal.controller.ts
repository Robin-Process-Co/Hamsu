import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from "@nestjs/swagger";
import { invalidateOffer } from "../competition/offer-invalidation";
import { monitorCompetition, monitorCompetitions } from "../competition/queries";
import { headerValue as one, type HeaderBag } from "@hamsu/shared";
import { authorizeCommand } from "../infra/admin-command";
import { requireUuid } from "../infra/errors";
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
    description: "403 SYNTHETIC_ACCOUNT_REQUIRED where only listed test accounts may act (D-362) and a party of this command is not one now; 503 SYNTHETIC_STANDING_UNAVAILABLE when identity cannot be read. Both come after the operator token was used: a retry needs a new one.",
  })
  async invalidate(
    @Headers() headers: HeaderBag,
    @Param("id") id: string,
    @Param("offerId") offerId: string,
    @Body() body: InvalidateOfferDto,
  ) {
    const { operatorId } = await authorizeCommand(headers, "offer.invalidate", "sensitive");
    requireUuid(offerId, "offerId");
    // The offer id is answered as the caller wrote it, as before.
    return invalidateOffer(operatorId, requireUuid(id, "id"), offerId, body, one(headers, "x-request-id") ?? null);
  }
}
