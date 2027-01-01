import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from "@nestjs/swagger";
import { Allow } from "class-validator";
import { listReleasedAllocations, recordReleaseCause, RELEASE_CAUSES } from "../competition/release-cause";
import { authorizeFinanceSuperAdmin } from "../infra/admin-command";
import { requireUuid } from "../infra/errors";

type HeaderBag = Record<string, string | string[] | undefined>;

/**
 * The fields are let through as they come and checked by the service, so that every refusal
 * carries its own code (`RELEASE_CAUSE_INVALID`, `REASON_REQUIRED`, ...). An unknown field is
 * still refused by the validation pipe.
 */
export class RecordReleaseCauseDto {
  @ApiProperty({ enum: RELEASE_CAUSES })
  @Allow()
  cause!: unknown;

  @ApiProperty({ description: "Why this cause was determined (3 to 2000 characters)." })
  @Allow()
  reason!: unknown;

  @ApiPropertyOptional({ description: "Reference to the supporting evidence (up to 500 characters). Required for every cause except undetermined." })
  @Allow()
  evidenceReference?: unknown;

  @ApiProperty({ nullable: true, format: "uuid", description: "The causeId in force when the operator decided, or null when none was recorded. 409 RELEASE_CAUSE_CHANGED when another is in force." })
  @Allow()
  expectedCauseId!: unknown;
}

/**
 * Release causes of allocations (Decision D-281). Internal network only; Kong routes nothing here.
 *
 * Super Admin only, checked in this service from the verified operator token, with the client and
 * audience of the competition finance commands. The recorded operator is the token's subject.
 * Nothing here issues or changes an invoice.
 */
@ApiTags("internal-finance")
@ApiBearerAuth("bearer")
@Controller("internal/finance/released-allocations")
export class InternalReleaseCauseController {
  @Get()
  @ApiOperation({ operationId: "listReleasedAllocations", summary: "Released allocations with their invoice obligations, cause in force and record of causes (Super Admin only)", description: "Oldest release first, in pages of allocations (`after` = the last `allocationId`; `nextAfter` is null when no further page exists). Only allocations with an open obligation unless `includeSettled=true`. No obligation of a released allocation is payable or invoiced (D-337): an open one reads `no_fee_before_disclosure`. `earlierRuleOnly=true` lists the items held under the earlier rule (`underEarlierRule`), for review; reading changes nothing. Audience: internal (hamsu-competition-finance-command). 503 FINANCIAL_COMMAND_DISABLED while the command client is not configured." })
  async list(
    @Headers() headers: HeaderBag, @Query("includeSettled") includeSettled?: string, @Query("after") after?: string,
    @Query("earlierRuleOnly") earlierRuleOnly?: string,
  ) {
    const from = after === undefined || after === "" ? null : requireUuid(after, "after");
    await authorizeFinanceSuperAdmin(headers, "release_cause.list", "read");
    // `earlierRuleOnly=true` is the report of D-337 item 4: the items held under the rule before it.
    return listReleasedAllocations({ includeSettled: includeSettled === "true", after: from, earlierRuleOnly: earlierRuleOnly === "true" });
  }

  @Post(":allocationId/cause")
  @HttpCode(200)
  @ApiOperation({ operationId: "recordReleaseCause", summary: "Record the cause of a release (Super Admin only)", description: "Audience: internal (hamsu-competition-finance-command). Needs a new operator token, used once. The cause decides no fee (D-337). A cause outside the participant also closes the participant's obligation without an invoice; that is final. 403 SYNTHETIC_ACCOUNT_REQUIRED where only listed test accounts may act (D-362) and a party of this command is not one now; 503 SYNTHETIC_STANDING_UNAVAILABLE when identity cannot be read. Both come after the operator token was used: a retry needs a new one." })
  async record(@Headers() headers: HeaderBag, @Param("allocationId") allocationId: string, @Body() body: RecordReleaseCauseDto) {
    const id = requireUuid(allocationId, "allocationId");
    const caller = await authorizeFinanceSuperAdmin(headers, "release_cause.record", "sensitive");
    return recordReleaseCause({ operatorId: caller.operatorId, sessionId: caller.sessionId, clientId: caller.clientId, tokenId: caller.tokenId }, id, body);
  }
}
