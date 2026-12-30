import { Body, Controller, HttpCode, Post, Req } from "@nestjs/common";
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiProperty, ApiTags } from "@nestjs/swagger";
import { IsIn, IsISO8601, IsString, IsUUID, MaxLength, MinLength } from "class-validator";
import type { Request } from "express";
import { authorizeKeyedCommand } from "../admin-command";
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
}

class RepresentativeCommandDto {
  @ApiProperty({ format: "uuid", description: "The signing-authority case; for a new video the CEO case." })
  @IsUUID()
  verificationCaseId!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  reason!: string;
}

class ActivateRepresentativeDto extends RepresentativeCommandDto {
  @ApiProperty({ format: "date-time", description: "Time of the identity evidence that the operator saw. Newer evidence is refused." })
  @IsISO8601({ strict: true })
  identityEvidenceAt!: string;
}

/**
 * Internal KYC commands (D-141; preliminary review per the D-144 amendment). Not routed by the public gateway or edge.
 * Each call carries the Admin backend client token and the operator's own token (D-161); the operator
 * recorded with the decision is the subject of the latter.
 */
@ApiTags("identity-kyc-command")
@ApiBearerAuth("kycCommand")
@ApiHeader({ name: "x-admin-operator-token", required: true, description: "Operator token from the Admin backend (D-161)" })
@ApiHeader({ name: "x-admin-permission", required: true })
@ApiHeader({ name: "x-admin-super-admin", required: false, description: "'true' from the Admin backend when the session is its recorded Super Admin; counts only with the realm role in the operator token (D-352)" })
@Controller()
export class KycCommandController {
  constructor(private readonly support: SupportService) {}

  @Post("internal/identity/kyc/final-decision")
  @HttpCode(200)
  @ApiOperation({
    summary: "Apply a final KYC decision from the Admin backend",
    description:
      "Requires a hamsu-admin-kyc-command client token and an operator token, both for audience hamsu-identity-kyc-command. " +
      "Admin checks current kyc:decide before calling. Identity does not resolve Admin RBAC. An approval of company_kyb, ceo_kyc " +
      "or authority needs two operators, or the Super Admin alone while the approval mode is one (D-352). With two, the first answers { decided: false, outcome: awaiting_second_approval } and changes nothing; " +
      "the same operator again gets 409 SECOND_APPROVER_REQUIRED. A returned or changed case starts again with a first approval.",
  })
  async decide(@Req() req: Request, @Body() body: FinalKycDecisionDto) {
    const { operatorId, superAdmin } = await authorizeKeyedCommand(req.headers, "kyc.final_decision", "sensitive");
    return this.support.decideVerificationCase(operatorId, {
      verificationCaseId: body.verificationCaseId,
      outcome: body.outcome,
      reason: body.reason,
    }, superAdmin);
  }

  @Post("internal/identity/kyc/activate-representative")
  @HttpCode(200)
  @ApiOperation({
    summary: "Check again whether an approved representative can be activated",
    description:
      "Same caller credential and permission (kyc:decide) as the final decision. Runs only the activation of D-290 with " +
      "its conditions, on an approved authority case, and needs as many operators as an approval ({ activated: false } first). 409 AUTHORITY_NOT_APPROVED or REPRESENTATIVE_CONDITIONS_MISSING: nothing changed.",
  })
  async activateRepresentative(@Req() req: Request, @Body() body: ActivateRepresentativeDto) {
    const { operatorId, superAdmin } = await authorizeKeyedCommand(req.headers, "kyc.activate_representative", "sensitive");
    return this.support.activateApprovedRepresentative(operatorId, {
      verificationCaseId: body.verificationCaseId, reason: body.reason, identityEvidenceAt: new Date(body.identityEvidenceAt),
    }, superAdmin);
  }

  @Post("internal/identity/kyc/deactivate-representative")
  @HttpCode(200)
  @ApiOperation({
    summary: "End an active representative who lost the authority",
    description:
      "Same caller credential and permission (kyc:decide) as the final decision (TD-012). The company has nobody who may act " +
      "for it until another representative is approved. 409 REPRESENTATIVE_NOT_ACTIVE: nothing changed.",
  })
  async deactivateRepresentative(@Req() req: Request, @Body() body: RepresentativeCommandDto) {
    const { operatorId } = await authorizeKeyedCommand(req.headers, "kyc.deactivate_representative", "sensitive");
    return this.support.deactivateRepresentative(operatorId, { verificationCaseId: body.verificationCaseId, reason: body.reason });
  }

  @Post("internal/identity/kyc/request-new-video")
  @HttpCode(200)
  @ApiOperation({
    summary: "Ask the person of an approved CEO case for another video",
    description:
      "Same caller credential and permission (kyc:decide) as the final decision. Only before the representative is decided; " +
      "the approval stays. The applicant sees the reason. 409 NEW_VIDEO_NOT_POSSIBLE: nothing changed.",
  })
  async requestNewVideo(@Req() req: Request, @Body() body: RepresentativeCommandDto) {
    const { operatorId } = await authorizeKeyedCommand(req.headers, "kyc.request_new_video", "sensitive");
    return this.support.requestNewVideo(operatorId, { verificationCaseId: body.verificationCaseId, reason: body.reason });
  }

  @Post("internal/identity/kyc/repeat-identity-inquiry")
  @HttpCode(200)
  @ApiOperation({
    summary: "Ask the registry again about the person of a case",
    description:
      "Same caller credential and permission (kyc:decide) as the final decision (D-344). For an iranian_individual_kyc or ceo_kyc case whose inquiry is " +
      "missing, unclear or a mismatch; uses the birth date given with the video. { result: matched | mismatched | indeterminate | technical_failure }. " +
      "409 IDENTITY_INQUIRY_NOT_POSSIBLE or SUBMISSION_IN_PROGRESS, 429 TOO_MANY_ATTEMPTS, 503 PROVIDER_NOT_ENABLED: nothing was asked.",
  })
  async repeatIdentityInquiry(@Req() req: Request, @Body() body: RepresentativeCommandDto) {
    const { operatorId } = await authorizeKeyedCommand(req.headers, "kyc.repeat_identity_inquiry", "sensitive");
    return this.support.repeatIdentityInquiry(operatorId, { verificationCaseId: body.verificationCaseId, reason: body.reason });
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
    const { operatorId } = await authorizeKeyedCommand(req.headers, "kyc.request_missing_information", "sensitive");
    return this.support.requestMissingInformation(operatorId, {
      verificationCaseId: body.verificationCaseId,
      reason: body.reason,
      authorizationBasis: KYC_PRELIMINARY_REVIEW,
    });
  }
}
