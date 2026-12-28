import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from "@nestjs/swagger";
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import { listReleasedObligations, recordReleaseCause, RELEASE_CAUSES } from "../competition/release-cause";
import { authorizeFinanceSuperAdmin } from "../infra/admin-command";
import { requireUuid } from "../infra/errors";

type HeaderBag = Record<string, string | string[] | undefined>;

export class RecordReleaseCauseDto {
  @ApiProperty({ enum: RELEASE_CAUSES })
  @IsIn(RELEASE_CAUSES as unknown as string[])
  cause!: string;

  @ApiProperty({ description: "Why this cause was determined." })
  @IsString()
  @MinLength(3)
  @MaxLength(2000)
  reason!: string;

  @ApiPropertyOptional({ description: "Reference to the supporting evidence. Required for every cause except undetermined." })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  evidenceReference?: string;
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
  @Get("obligations")
  @ApiOperation({ operationId: "listReleasedObligations", summary: "Invoice obligations of released allocations with their cause (Super Admin only)", description: "Oldest release first, in pages (`after` = the last `obligationId`, answer `nextAfter`). Only those still waiting unless `includeSettled=true`. Audience: internal (hamsu-competition-finance-command). 503 FINANCIAL_COMMAND_DISABLED while the command client is not configured." })
  async list(@Headers() headers: HeaderBag, @Query("includeSettled") includeSettled?: string, @Query("after") after?: string) {
    const from = after === undefined || after === "" ? null : requireUuid(after, "after");
    await authorizeFinanceSuperAdmin(headers, "release_cause.list", "read");
    // Waiting ones only unless asked: a settled obligation must never push an undecided one off the page.
    return listReleasedObligations({ includeSettled: includeSettled === "true", after: from });
  }

  @Post(":allocationId/cause")
  @HttpCode(200)
  @ApiOperation({ operationId: "recordReleaseCause", summary: "Record the cause of a release (Super Admin only)", description: "Audience: internal (hamsu-competition-finance-command). Needs a new operator token, used once. A cause outside the participant closes the participant's obligation without an invoice; that is final." })
  async record(@Headers() headers: HeaderBag, @Param("allocationId") allocationId: string, @Body() body: RecordReleaseCauseDto) {
    const id = requireUuid(allocationId, "allocationId");
    const caller = await authorizeFinanceSuperAdmin(headers, "release_cause.record", "sensitive");
    return recordReleaseCause({ operatorId: caller.operatorId, sessionId: caller.sessionId, clientId: caller.clientId, tokenId: caller.tokenId }, id, body);
  }
}
