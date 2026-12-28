import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from "@nestjs/swagger";
import { headerValue as one, type HeaderBag } from "@hamsu/shared";
import { authorizeCommand } from "../infra/admin-command";
import { requireUuid } from "../infra/errors";
import { cancelByAdmin } from "../opportunity/lifecycle";
import { adminDetail, adminList } from "../opportunity/queries";
import { approveOpportunity, rejectOpportunity } from "../opportunity/review";
import { ReasonDto } from "./dto";


/**
 * Internal Admin commands for opportunities. `/internal/marketplace` is not a Kong route.
 *
 * Only `opportunity.cancel` has an approved permission key (`opportunity:cancel`, D-075).
 * Review, approve and reject have no approved key in rbac.md §15 and are refused for every
 * caller until the owner records one.
 */
@ApiTags("internal-marketplace")
@ApiBearerAuth("bearer")
@ApiHeader({ name: "x-admin-operator-token", required: true, description: "Operator token from the Admin backend (D-161)" })
@ApiHeader({ name: "x-admin-permission", required: true })
@Controller("internal/marketplace/opportunities")
export class InternalOpportunitiesController {
  @Get()
  @ApiOperation({ summary: "Supervision list / approval queue (fail-closed: permission key OPEN)" })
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
  @ApiOperation({ summary: "Supervision detail with approvals and history (fail-closed: permission key OPEN)" })
  async detail(@Headers() headers: HeaderBag, @Param("id") id: string) {
    await authorizeCommand(headers, "opportunity.review", "read");
    return adminDetail(requireUuid(id, "id"));
  }

  @Post(":id/approve")
  @HttpCode(200)
  @ApiOperation({ summary: "Approve publication (fail-closed: permission key OPEN; D-018, D-020, D-022 guards)" })
  async approve(@Headers() headers: HeaderBag, @Param("id") id: string) {
    const { operatorId } = await authorizeCommand(headers, "opportunity.approve", "sensitive");
    return approveOpportunity(requireUuid(id, "id"), operatorId, one(headers, "x-request-id") ?? null);
  }

  @Post(":id/reject")
  @HttpCode(200)
  @ApiOperation({ summary: "Reject with a recorded reason (fail-closed: permission key OPEN; D-019)" })
  async reject(@Headers() headers: HeaderBag, @Param("id") id: string, @Body() body: ReasonDto) {
    const { operatorId } = await authorizeCommand(headers, "opportunity.reject", "sensitive");
    return rejectOpportunity(requireUuid(id, "id"), operatorId, body.reason.trim(), one(headers, "x-request-id") ?? null);
  }

  @Post(":id/cancel")
  @HttpCode(200)
  @ApiOperation({ summary: "Administrative cancellation with reason (`opportunity:cancel`, D-075)" })
  async cancel(@Headers() headers: HeaderBag, @Param("id") id: string, @Body() body: ReasonDto) {
    const { operatorId } = await authorizeCommand(headers, "opportunity.cancel", "sensitive");
    return cancelByAdmin(requireUuid(id, "id"), operatorId, body.reason.trim(), one(headers, "x-request-id") ?? null);
  }
}
