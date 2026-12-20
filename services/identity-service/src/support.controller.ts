import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Req, UseGuards } from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
import { IsString, IsUUID, MaxLength, MinLength } from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import type { Request } from "express";
import { AdminBearerGuard, type AdminActor } from "./admin-auth";
import { SupportService } from "./support.service";

class RequestMissingInformationDto {
  @ApiProperty({ description: "Shown to the applicant as the correction reason" })
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  reason!: string;
}

class DeactivateIncompleteDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  userAccountId!: string;

  @ApiProperty({ format: "uuid" })
  @IsUUID()
  supportTicketId!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  reason!: string;
}

class OpenTicketDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  ticketType!: string;

  @ApiPropertyOptional({ format: "uuid" })
  @IsUUID()
  userAccountId?: string;

  @ApiPropertyOptional()
  @IsString()
  summary?: string;
}

class EnsureCaseDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  userAccountId!: string;
}

@ApiTags("identity-support")
@ApiBearerAuth()
@UseGuards(AdminBearerGuard)
@Controller("api/v1/identity/support")
export class SupportController {
  constructor(private readonly support: SupportService) {}

  private actor(req: Request & { adminActor?: AdminActor }): AdminActor {
    return req.adminActor!;
  }

  @Get("tickets")
  @ApiOperation({ summary: "List open support tickets (identity discrepancies / deactivation)" })
  @ApiOkResponse()
  listTickets() {
    return this.support.listOpenTickets();
  }

  @Get("verification/non-iranian-identity")
  @ApiOperation({
    summary: "Non-Iranian identity review queue",
    description:
      "Final decisions are applied only through the internal D-141 command, never on this public route.",
  })
  listNonIranianIdentity() {
    return this.support.listVerificationQueue("non_iranian_identity");
  }

  @Post("tickets")
  @ApiOperation({ summary: "Open a support ticket" })
  openTicket(@Body() body: OpenTicketDto) {
    return this.support.openTicket(body);
  }

  @Post("verification/non-iranian-identity/ensure")
  @ApiOperation({ summary: "Ensure a non-Iranian identity case exists for review" })
  ensureCase(@Body() body: EnsureCaseDto) {
    return this.support.ensureNonIranianIdentityCase(body.userAccountId);
  }

  @Post("verification/cases/:caseId/request-missing-information")
  @HttpCode(200)
  @ApiOperation({
    summary: "Preliminary review: return a submitted case for correction (D-144)",
    description:
      "Not a final decision. Requires the Admin realm super_admin role until D-124 catalogs a key. Audited.",
  })
  requestMissingInformation(
    @Req() req: Request & { adminActor?: AdminActor },
    @Param("caseId", new ParseUUIDPipe()) caseId: string,
    @Body() body: RequestMissingInformationDto,
  ) {
    return this.support.requestMissingInformation(this.actor(req), {
      verificationCaseId: caseId,
      reason: body.reason,
    });
  }

  @Post("registration/deactivate-incomplete")
  @ApiOperation({
    summary: "§10 deactivate incomplete registration (unavailable)",
    description:
      "Fail-closed until obligation/contract/finance eligibility integrations and D-124 authorization can be enforced. Missing evidence is not treated as eligibility.",
  })
  deactivate(
    @Req() req: Request & { adminActor?: AdminActor },
    @Body() body: DeactivateIncompleteDto,
  ) {
    return this.support.deactivateIncompleteRegistration(this.actor(req), body);
  }
}
