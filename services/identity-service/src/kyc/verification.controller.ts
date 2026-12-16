import { Body, Controller, Get, Headers, Post } from "@nestjs/common";
import { Type } from "class-transformer";
import {
  ApiBadRequestResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsArray, IsOptional, IsString, IsUUID, MinLength, ValidateNested } from "class-validator";
import { IdentityErrorBodyDto } from "../dto/auth.dto";
import { KycService } from "./kyc.service";

class SmsAccessCompleteDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  challengeId!: string;

  @ApiProperty()
  @IsString()
  @MinLength(4)
  code!: string;
}

class VisualKycSubmitDto {
  @ApiProperty({ description: "YYYY-MM-DD; collected at verification stage, not registration" })
  @IsString()
  @MinLength(8)
  birthDate!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  nationalCardSerial!: string;

  @ApiProperty({ description: "Base64 video; max 5 MB decoded (D-118). Never logged." })
  @IsString()
  @MinLength(8)
  videoBase64!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  contentType?: string;
}

class PassportSubmitDto {
  @ApiProperty()
  @IsString()
  @MinLength(2)
  countryOfIssuance!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  passportNumber!: string;

  @ApiPropertyOptional({ description: "Opaque object key reference; no document bytes in API logs" })
  @IsOptional()
  @IsString()
  objectKey?: string;
}

class RepresentativeDocumentDto {
  @ApiProperty({ description: "Opaque configured document code. Not a jurisdiction catalog." })
  @IsString()
  @MinLength(1)
  documentCode!: string;

  @ApiProperty({ description: "Opaque storage reference. Bytes are not accepted here." })
  @IsString()
  @MinLength(1)
  objectKey!: string;
}

class RepresentativeChangeDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  organizationId!: string;

  @ApiProperty({ format: "uuid" })
  @IsUUID()
  proposedUserAccountId!: string;

  @ApiProperty({ type: [RepresentativeDocumentDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RepresentativeDocumentDto)
  documents!: RepresentativeDocumentDto[];
}

class FixtureCheckDto {
  @ApiProperty()
  @IsString()
  purpose!: string;

  @ApiProperty()
  @IsString()
  result!: string;
}

@ApiTags("auth-verification")
@Controller("api/v1/auth/verification")
export class VerificationController {
  constructor(private readonly kyc: KycService) {}

  @Post("mobile-ownership/start")
  @ApiOperation({
    summary: "Start national-ID/mobile ownership match (Iranian KYC step 1)",
    description:
      "Uses Finnotech mock by default in development. Live enablement remains OPEN. Distinct from SMS access and Visual KYC.",
  })
  @ApiHeader({ name: "x-session-id", required: true })
  @ApiUnauthorizedResponse({ type: IdentityErrorBodyDto })
  async ownership(@Headers("x-session-id") sessionId?: string) {
    const userId = await this.kyc.requireSessionUser(sessionId);
    return this.kyc.startOwnershipMatch(userId);
  }

  @Post("sms-access/start")
  @ApiOperation({
    summary: "Start SMS access verification (Iranian KYC step 2)",
    description:
      "Requires matched ownership. Outbound SMS provider mapping remains OPEN (D-121); mock/fixture delivery when enabled.",
  })
  @ApiHeader({ name: "x-session-id", required: true })
  async smsStart(@Headers("x-session-id") sessionId?: string) {
    const userId = await this.kyc.requireSessionUser(sessionId);
    return this.kyc.startSmsAccess(userId);
  }

  @Post("sms-access/complete")
  @ApiOperation({ summary: "Complete SMS access verification with purpose-bound code" })
  @ApiHeader({ name: "x-session-id", required: true })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  async smsComplete(
    @Headers("x-session-id") sessionId: string | undefined,
    @Body() body: SmsAccessCompleteDto,
  ) {
    const userId = await this.kyc.requireSessionUser(sessionId);
    return this.kyc.completeSmsAccess(userId, body.challengeId, body.code);
  }

  @Post("visual-kyc/submit")
  @ApiOperation({
    summary: "Submit client-captured Visual KYC video (D-118)",
    description:
      "Direct compareLiveVideoWithNationalCard integration path. D-119 routes scores to human review. D-120 returns temporary unavailability without rejection.",
  })
  @ApiHeader({ name: "x-session-id", required: true })
  async visual(
    @Headers("x-session-id") sessionId: string | undefined,
    @Body() body: VisualKycSubmitDto,
  ) {
    const userId = await this.kyc.requireSessionUser(sessionId);
    return this.kyc.submitVisualKyc(userId, body);
  }

  @Post("non-iranian/passport")
  @ApiOperation({
    summary: "Submit passport metadata for non-Iranian support identity review",
    description: "No blanket video or Iranian-mobile requirement. Mobile review remains a separate case.",
  })
  @ApiHeader({ name: "x-session-id", required: true })
  async passport(
    @Headers("x-session-id") sessionId: string | undefined,
    @Body() body: PassportSubmitDto,
  ) {
    const userId = await this.kyc.requireSessionUser(sessionId);
    return this.kyc.submitNonIranianPassport(userId, body);
  }

  @Post("legal-entity/company-kyb/start")
  @ApiOperation({
    summary: "Start company KYB companyInfo evidence lookup",
    description:
      "Company lookup results are evidence only — not CEO identity or signing authority (§11.2).",
  })
  @ApiHeader({ name: "x-session-id", required: true })
  async companyKyb(@Headers("x-session-id") sessionId?: string) {
    const userId = await this.kyc.requireSessionUser(sessionId);
    return this.kyc.startCompanyKyb(userId);
  }

  @Post("representative-change")
  @ApiOperation({
    summary: "Submit an authorized representative change",
    description:
      "kyc-eligibility.md §6. Distinct from initial authority verification. The current representative stays active until kyc:decide approval. Account-management screen routing is not specified; this is the server write.",
  })
  @ApiHeader({ name: "x-session-id", required: true })
  async representativeChange(
    @Headers("x-session-id") sessionId: string | undefined,
    @Body() body: RepresentativeChangeDto,
  ) {
    const userId = await this.kyc.requireSessionUser(sessionId);
    return this.kyc.submitRepresentativeChange(userId, body);
  }

  @Get("eligibility")
  @ApiOperation({
    summary: "Server-side participation eligibility gate",
    description:
      "Account creation, email verification, and limited dashboard do not entitle offer submission.",
  })
  @ApiHeader({ name: "x-session-id", required: true })
  @ApiOkResponse()
  async eligibility(@Headers("x-session-id") sessionId?: string) {
    const userId = await this.kyc.requireSessionUser(sessionId);
    return this.kyc.evaluateEligibility(userId);
  }

  @Post("dev/fixture-mark-check")
  @ApiOperation({
    summary: "Development fixture only — mark a check result",
    description: "Requires HAMSU_KYC_DEV_FIXTURES=1. Not available otherwise.",
  })
  @ApiHeader({ name: "x-session-id", required: true })
  async fixtureMark(
    @Headers("x-session-id") sessionId: string | undefined,
    @Body() body: FixtureCheckDto,
  ) {
    const userId = await this.kyc.requireSessionUser(sessionId);
    return this.kyc.fixtureMarkCheck(userId, body.purpose, body.result);
  }
}
