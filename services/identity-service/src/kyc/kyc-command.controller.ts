import { Body, Controller, HttpCode, Post, Req } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from "@nestjs/swagger";
import { IsIn, IsString, IsUUID, MaxLength, MinLength } from "class-validator";
import type { Request } from "express";
import { logInfo } from "@hamsu/shared";
import { parseAdminBearer } from "../admin-auth";
import { authenticateKycCommandCaller } from "./kyc-command-auth";
import { KYC_PRELIMINARY_REVIEW, SupportService } from "../support.service";

class FinalKycDecisionDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  verificationCaseId!: string;

  @ApiProperty({ enum: ["approved", "rejected"] })
  @IsIn(["approved", "rejected"])
  outcome!: "approved" | "rejected";

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  reason!: string;

  @ApiProperty({ description: "Operator id from the authenticated Admin session; audit context only." })
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  operatorId!: string;
}

class RequestMissingInformationDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  verificationCaseId!: string;

  @ApiProperty({ description: "Shown to the applicant." })
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  reason!: string;

  @ApiProperty({ description: "Operator id from the authenticated Admin session; audit context only." })
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  operatorId!: string;
}

/**
 * Internal KYC commands (D-141; preliminary review per the D-144 amendment). Not routed by the public gateway or edge.
 * The caller is the Admin backend client token, not an operator token.
 */
@ApiTags("identity-kyc-command")
@ApiBearerAuth("kycCommand")
@Controller()
export class KycCommandController {
  constructor(private readonly support: SupportService) {}

  @Post("internal/identity/kyc/final-decision")
  @HttpCode(200)
  @ApiOperation({
    summary: "Apply a final KYC decision from the Admin backend",
    description:
      "Requires a hamsu-admin-kyc-command client token (audience hamsu-identity-kyc-command). " +
      "Admin checks current kyc:decide before calling. Identity does not resolve Admin RBAC.",
  })
  async decide(@Req() req: Request, @Body() body: FinalKycDecisionDto) {
    await authenticateKycCommandCaller(parseAdminBearer(req.headers.authorization));
    logInfo("identity-service", "kyc_command_received", { outcome: body.outcome });
    return this.support.decideVerificationCase(body.operatorId, {
      verificationCaseId: body.verificationCaseId,
      outcome: body.outcome,
      reason: body.reason,
    });
  }

  @Post("internal/identity/kyc/request-missing-information")
  @HttpCode(200)
  @ApiOperation({
    summary: "Return a submitted case to the applicant for correction",
    description:
      "Same caller credential as the final decision. Admin checks current kyc:preliminary:review " +
      "before calling. Only a case under_review moves to correction_required. Not a final decision.",
  })
  async requestMissingInformation(@Req() req: Request, @Body() body: RequestMissingInformationDto) {
    await authenticateKycCommandCaller(parseAdminBearer(req.headers.authorization));
    logInfo("identity-service", "kyc_command_received", { action: "request_missing_info" });
    return this.support.requestMissingInformation(body.operatorId, {
      verificationCaseId: body.verificationCaseId,
      reason: body.reason,
      authorizationBasis: KYC_PRELIMINARY_REVIEW,
    });
  }
}
