import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from "@nestjs/swagger";
import { headerValue as one, type HeaderBag } from "@hamsu/shared";
import { authorizeCommand } from "../infra/admin-command";
import { requireUuid } from "../infra/errors";
import { cancelByAdmin } from "../opportunity/lifecycle";
import { adminDetail, adminList } from "../opportunity/queries";
import { approveOpportunity, rejectOpportunity } from "../opportunity/review";
import { requireSyntheticOrganizer } from "../opportunity/stage-review";
import { ReasonDto } from "./dto";


/**
 * Internal Admin commands for opportunities. `/internal/marketplace` is not a Kong route.
 *
 * The two reads need `opportunity:review` (D-191) and the cancellation `opportunity:cancel` (D-075).
 * Approve and reject are refused for every caller (D-191), except on the Iranian Test/Stage
 * server while its setting is on (D-362 item 1): there the Super Admin decides on opportunities of
 * listed synthetic test accounts only. D-018 stands: nobody decides on an own opportunity.
 */
@ApiTags("internal-marketplace")
@ApiBearerAuth("bearer")
@ApiHeader({ name: "x-admin-operator-token", required: true, description: "Operator token from the Admin backend (D-161)" })
@ApiHeader({ name: "x-admin-permission", required: true })
@Controller("internal/marketplace/opportunities")
export class InternalOpportunitiesController {
  @Get()
  @ApiOperation({ summary: "Supervision list / approval queue (opportunity:review)" })
  async list(
    @Headers() headers: HeaderBag,
    @Query("limit") limit?: string,
    @Query("cursor") cursor?: string,
    @Query("state") state?: string,
    @Query("attention") attention?: string,
  ) {
    await authorizeCommand(headers, "opportunity.review", "read");
    return adminList({ limit, cursor, state, attention });
  }

  @Get(":id")
  @ApiOperation({ summary: "Supervision detail with approvals and history (opportunity:review)" })
  async detail(@Headers() headers: HeaderBag, @Param("id") id: string) {
    await authorizeCommand(headers, "opportunity.review", "read");
    return adminDetail(requireUuid(id, "id"));
  }

  @Post(":id/approve")
  @HttpCode(200)
  @ApiOperation({ summary: "Approve publication (closed everywhere; Stage only by D-362: Super Admin, opportunity:approve, synthetic organizer; D-018, D-020, D-022 guards)" })
  async approve(@Headers() headers: HeaderBag, @Param("id") id: string) {
    const opportunityId = requireUuid(id, "id");
    const caller = await authorizeCommand(headers, "opportunity.approve", "sensitive");
    const { operatorId } = caller;
    await requireSyntheticOrganizer(opportunityId, "opportunity.approve", caller);
    return approveOpportunity(opportunityId, operatorId, one(headers, "x-request-id") ?? null);
  }

  @Post(":id/reject")
  @HttpCode(200)
  @ApiOperation({ summary: "Reject with a recorded reason (closed everywhere; Stage only by D-362: Super Admin, opportunity:reject, synthetic organizer; D-019)" })
  async reject(@Headers() headers: HeaderBag, @Param("id") id: string, @Body() body: ReasonDto) {
    const opportunityId = requireUuid(id, "id");
    const caller = await authorizeCommand(headers, "opportunity.reject", "sensitive");
    const { operatorId } = caller;
    await requireSyntheticOrganizer(opportunityId, "opportunity.reject", caller);
    return rejectOpportunity(opportunityId, operatorId, body.reason.trim(), one(headers, "x-request-id") ?? null);
  }

  @Post(":id/cancel")
  @HttpCode(200)
  @ApiOperation({ summary: "Administrative cancellation with reason (`opportunity:cancel`, D-075)" })
  async cancel(@Headers() headers: HeaderBag, @Param("id") id: string, @Body() body: ReasonDto) {
    const { operatorId } = await authorizeCommand(headers, "opportunity.cancel", "sensitive");
    return cancelByAdmin(requireUuid(id, "id"), operatorId, body.reason.trim(), one(headers, "x-request-id") ?? null);
  }
}
