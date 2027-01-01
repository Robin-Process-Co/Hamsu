import { Body, Controller, Get, HttpCode, Param, Post, Req } from "@nestjs/common";
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiForbiddenResponse, ApiHeader, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiProperty,
  ApiTags, ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { headerValue } from "@hamsu/shared";
import { IsArray, IsInt, IsString, Max, MaxLength, Min, MinLength } from "class-validator";
import type { Request } from "express";
import { authorizeKeyedCommand } from "../admin-command";
import { IdentityErrorBodyDto } from "../dto/auth.dto";
import { approveEvidencePolicy, evidencePolicies, evidencePolicy, prepareEvidencePolicy, retireEvidencePolicy } from "./evidence-policy";

const MAX_VERSION = 1_000_000;

class VersionDto {
  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  @Max(MAX_VERSION)
  version!: number;
}

class PrepareDto {
  @ApiProperty({ description: "The newest version that the operator saw; 0 when there is none" })
  @IsInt()
  @Min(0)
  @Max(MAX_VERSION)
  basedOn!: number;

  @ApiProperty({
    type: "array", items: { type: "object" },
    description:
      "All rules of the version, 1 to 500, each with exactly: partyType (natural_person, legal_entity), scheme (passport, national_identity_document, residence_identifier, " +
      "company_registration, lei, tax_identifier), issuingCountry, jurisdiction, issuingAuthority (empty text where it does not apply), characters (digits, letters_digits), " +
      "minLength, maxLength (1 to 64), canEstablishParty (never true for lei and tax_identifier).",
  })
  @IsArray()
  rules!: unknown;

  @ApiProperty({ description: "What this version changes and why" })
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  changeNote!: string;
}

class ApproveDto extends VersionDto {
  @ApiProperty({ description: "Where the basis of the approval is recorded" })
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  approvalReference!: string;
}

class RetireDto extends VersionDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  reason!: string;
}

class EvidenceVersionDto {
  @ApiProperty() version!: number;
  @ApiProperty({ enum: ["draft", "approved", "retired"] }) status!: string;
  @ApiProperty() ruleCount!: number;
  @ApiProperty({ description: "Whether the operator who asks prepared it" }) isAuthor!: boolean;
  @ApiProperty() preparedBy!: string;
  @ApiProperty({ format: "date-time" }) preparedAt!: string;
  @ApiProperty({ type: String, nullable: true }) changeNote!: string | null;
  @ApiProperty({ type: String, nullable: true }) approvedBy!: string | null;
  @ApiProperty({ type: String, nullable: true }) approvalReference!: string | null;
  @ApiProperty({ type: Boolean, nullable: true, description: "Prepared and approved by the same person; null for a draft" }) soleApproval!: boolean | null;
  @ApiProperty({ type: String, format: "date-time", nullable: true }) effectiveFrom!: string | null;
  @ApiProperty({ type: String, format: "date-time", nullable: true }) effectiveUntil!: string | null;
  @ApiProperty({ type: String, nullable: true }) retiredBy!: string | null;
  @ApiProperty({ type: String, nullable: true }) retireReason!: string | null;
}

class EvidenceVersionsDto {
  @ApiProperty({ description: "0 when there is none" }) newest!: number;
  @ApiProperty({ type: Number, nullable: true }) inForce!: number | null;
  @ApiProperty({ type: [EvidenceVersionDto] }) versions!: EvidenceVersionDto[];
}

class EvidenceVersionWithRulesDto extends EvidenceVersionDto {
  @ApiProperty({ type: "array", items: { type: "object" }, description: "As in prepare; characters, minLength and maxLength are null where a rule was not described by them" })
  rules!: unknown[];
}

/** Whoever may prepare or approve may read; the Admin backend states the key that it checked. */
const authorizeRead = (req: Request) => authorizeKeyedCommand(
  req.headers, headerValue(req.headers, "x-admin-permission") === "kyc:evidence_policy:approve" ? "evidence_policy.approve" : "evidence_policy.prepare", "read");

/** Internal routes for the Admin backend, which checked the operator's permission. Not routed by the gateway. */
@ApiTags("identity-evidence-policy")
@ApiBearerAuth("kycCommand")
@ApiHeader({ name: "x-admin-operator-token", required: true, description: "Operator token from the Admin backend (D-161)" })
@ApiHeader({ name: "x-admin-permission", required: true })
@ApiHeader({ name: "x-admin-super-admin", required: false, description: "'true' from the Admin backend when the session is its recorded Super Admin; counts only with the realm role in the operator token (D-352)" })
@ApiUnauthorizedResponse({ type: IdentityErrorBodyDto })
@ApiForbiddenResponse({ type: IdentityErrorBodyDto })
@Controller("internal/identity/evidence-policies")
export class EvidencePolicyController {
  @Get()
  @ApiOperation({ summary: "Every version of the evidence policy, newest first", description: "kyc:evidence_policy:prepare or kyc:evidence_policy:approve." })
  @ApiOkResponse({ type: EvidenceVersionsDto })
  async list(@Req() req: Request) {
    const { operatorId } = await authorizeRead(req);
    return evidencePolicies(operatorId);
  }

  @Get(":version")
  @ApiOperation({ summary: "One version with its rules", description: "kyc:evidence_policy:prepare or kyc:evidence_policy:approve." })
  @ApiOkResponse({ type: EvidenceVersionWithRulesDto })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  @ApiNotFoundResponse({ type: IdentityErrorBodyDto })
  async one(@Req() req: Request, @Param() input: VersionDto) {
    const { operatorId } = await authorizeRead(req);
    return evidencePolicy(operatorId, input.version);
  }

  @Post("prepare")
  @HttpCode(200)
  @ApiOperation({
    summary: "Record the next version as a draft",
    description: "kyc:evidence_policy:prepare. A version is never edited; a correction is the next version. 409 EVIDENCE_POLICY_CHANGED: a newer version exists.",
  })
  @ApiOkResponse({ description: "{ version, status }" })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  @ApiConflictResponse({ type: IdentityErrorBodyDto })
  async prepare(@Req() req: Request, @Body() body: PrepareDto) {
    const { operatorId } = await authorizeKeyedCommand(req.headers, "evidence_policy.prepare", "sensitive");
    return prepareEvidencePolicy(operatorId, body);
  }

  @Post("approve")
  @HttpCode(200)
  @ApiOperation({
    summary: "Put the newest draft in force",
    description:
      "kyc:evidence_policy:approve. Ends the version before it in the same step. Opens no review and approves nobody. 409: SECOND_PERSON_REQUIRED for the person who prepared it, " +
      "except the Super Admin while the approval mode of evidence_policy is one (D-356), EVIDENCE_POLICY_NOT_OPEN, EVIDENCE_POLICY_CHANGED.",
  })
  @ApiOkResponse({ description: "{ version, status }" })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  @ApiNotFoundResponse({ type: IdentityErrorBodyDto })
  @ApiConflictResponse({ type: IdentityErrorBodyDto })
  async approve(@Req() req: Request, @Body() body: ApproveDto) {
    const { operatorId, superAdmin } = await authorizeKeyedCommand(req.headers, "evidence_policy.approve", "sensitive");
    return approveEvidencePolicy(operatorId, body, superAdmin);
  }

  @Post("retire")
  @HttpCode(200)
  @ApiOperation({
    summary: "End the version in force without another one",
    description: "kyc:evidence_policy:approve. No further foreign evidence is accepted; what was verified stays. 409 EVIDENCE_POLICY_NOT_IN_FORCE.",
  })
  @ApiOkResponse({ description: "{ version, status }" })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  @ApiNotFoundResponse({ type: IdentityErrorBodyDto })
  @ApiConflictResponse({ type: IdentityErrorBodyDto })
  async retire(@Req() req: Request, @Body() body: RetireDto) {
    const { operatorId } = await authorizeKeyedCommand(req.headers, "evidence_policy.approve", "sensitive");
    return retireEvidencePolicy(operatorId, body);
  }
}
