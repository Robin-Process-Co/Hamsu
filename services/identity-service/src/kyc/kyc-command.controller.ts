import { Body, Controller, HttpCode, Post, Req } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from "@nestjs/swagger";
import { IsIn, IsString, IsUUID, MaxLength, MinLength } from "class-validator";
import type { Request } from "express";
import { logInfo } from "@hamsu/shared";
import { parseAdminBearer } from "../admin-auth";
import { authenticateKycCommandCaller } from "./kyc-command-auth";
import { SupportService } from "../support.service";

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

/**
 * Internal final-KYC command (D-141). Not routed by the public gateway or edge.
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
}
