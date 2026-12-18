import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from "@nestjs/swagger";
import { IsIn, IsOptional, IsString, IsUUID, MinLength } from "class-validator";
import type { Request } from "express";
import { AdminBearerGuard, type AdminActor } from "./admin-auth";
import {
  SupportService,
  VERIFICATION_QUEUE_KINDS,
  type VerificationQueueKind,
} from "./support.service";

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

class DecideCaseDto {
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

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  checkPurpose?: string;
}

class RequestMissingDto {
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
  @IsOptional()
  userAccountId?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  summary?: string;
}

class EnsureCaseDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  userAccountId!: string;

  @ApiPropertyOptional({ enum: VERIFICATION_QUEUE_KINDS })
  @IsOptional()
  @IsIn([...VERIFICATION_QUEUE_KINDS])
  caseKind?: VerificationQueueKind;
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

  @Get("verification/queues")
  @ApiOperation({
    summary: "Verification / authority review queues",
    description:
      "Lists under_review / in_progress / correction_required cases. Final decide requires kyc:decide.",
  })
  listQueues(@Query("kind") kind?: string) {
    if (kind) {
      return this.support.listVerificationQueue(kind);
    }
    return this.support.listAllVerificationQueues();
  }

  @Get("verification/non-iranian-identity")
  @ApiOperation({
    summary: "Non-Iranian identity review queue",
    description: "Final decide requires kyc:decide. No mandatory video/phone for all users.",
  })
  listNonIranianIdentity() {
    return this.support.listVerificationQueue("non_iranian_identity");
  }

  @Get("verification/non-iranian-mobile")
  @ApiOperation({
    summary: "Non-Iranian mobile review queue (separate from identity)",
  })
  listNonIranianMobile() {
    return this.support.listVerificationQueue("non_iranian_mobile");
  }

  @Get("verification/representatives")
  @ApiOperation({ summary: "Authorized representative-change review queue" })
  listRepresentatives() {
    return this.support.listPendingRepresentativeChanges();
  }

  @Get("verification/cases/:id")
  @ApiOperation({
    summary: "Verification case detail + decision history",
    description:
      "Restricted document metadata only when actor has kyc:decide. No document bytes or biometrics.",
  })
  getCase(
    @Req() req: Request & { adminActor?: AdminActor },
    @Param("id") id: string,
  ) {
    return this.support.getCaseDetail(this.actor(req), id);
  }

  @Get("verification/cases/:id/evidence")
  @ApiOperation({
    summary: "Restricted evidence metadata (kyc:decide)",
    description: "Metadata only — no personal document bytes or biometrics in response or logs.",
  })
  getEvidence(
    @Req() req: Request & { adminActor?: AdminActor },
    @Param("id") id: string,
  ) {
    return this.support.getCaseEvidence(this.actor(req), id);
  }

  @Get("verification/cases/:id/history")
  @ApiOperation({ summary: "Decision / status-change history for a case" })
  getHistory(@Param("id") id: string) {
    return this.support.listDecisionHistory(id);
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

  @Post("verification/cases/ensure")
  @ApiOperation({ summary: "Ensure a verification case exists for a user and kind" })
  ensureAny(@Body() body: EnsureCaseDto) {
    return this.support.ensureCase(
      body.userAccountId,
      body.caseKind || "non_iranian_identity",
    );
  }

  @Post("verification/cases/:id/request-missing-info")
  @ApiOperation({
    summary: "Request missing information (non-final)",
    description: "Sets correction_required with required reason. Does not grant decide authority.",
  })
  requestMissing(
    @Req() req: Request & { adminActor?: AdminActor },
    @Param("id") id: string,
    @Body() body: RequestMissingDto,
  ) {
    return this.support.requestMissingInformation(this.actor(req), {
      verificationCaseId: id,
      reason: body.reason,
    });
  }

  @Post("verification/non-iranian-identity/decide")
  @ApiOperation({
    summary: "Retired final approve/reject path",
    description:
      "Retired by D-134. An operator token does not apply a final KYC decision. No case mutation.",
  })
  decide() {
    return this.rejectRetiredFinalDecide();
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
    summary: "Retired final decide path",
    description:
      "Retired by D-134. An operator token does not apply a final KYC decision. No case mutation. The Admin backend calls POST /internal/identity/kyc/final-decision.",
  })
  decideCase() {
    return this.rejectRetiredFinalDecide();
  }

  private rejectRetiredFinalDecide(): never {
    throw new ForbiddenException({
      code: "FINAL_KYC_COMMAND_REQUIRED",
      message: "Final KYC decisions are accepted only from the authenticated Admin backend",
    });
  }
}
