import { Body, Controller, Get, Post, Req, UseGuards } from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
import { IsIn, IsString, IsUUID, MinLength } from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import type { Request } from "express";
import { AdminBearerGuard, type AdminActor } from "./admin-auth";
import { SupportService } from "./support.service";

class DecideNonIranianDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  verificationCaseId!: string;

  @ApiProperty({ enum: ["approved", "rejected"] })
  @IsIn(["approved", "rejected"])
  outcome!: "approved" | "rejected";

  @ApiProperty()
  @IsString()
  @MinLength(1)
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
    description: "Final decide requires kyc:decide. No mandatory video/phone for all users.",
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

  @Post("verification/non-iranian-identity/decide")
  @ApiOperation({ summary: "Final approve/reject non-Iranian identity (kyc:decide)" })
  decide(
    @Req() req: Request & { adminActor?: AdminActor },
    @Body() body: DecideNonIranianDto,
  ) {
    return this.support.decideNonIranianIdentity(this.actor(req), body);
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

  @Post("verification/decide")
  @ApiOperation({
    summary: "Final decide for a verification case (kyc:decide)",
    description:
      "Covers Visual KYC human review (D-119), non-Iranian mobile, CEO/authority cases. Scores alone never auto-decide.",
  })
  decideCase(
    @Req() req: Request & { adminActor?: AdminActor },
    @Body()
    body: {
      verificationCaseId: string;
      outcome: "approved" | "rejected";
      reason: string;
      checkPurpose?: string;
    },
  ) {
    return this.support.decideVerificationCase(this.actor(req), body);
  }
}
