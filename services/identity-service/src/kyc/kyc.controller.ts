import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpCode,
  Param,
  ParseEnumPipe,
  Post,
  UnauthorizedException,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCookieAuth,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProperty,
  ApiPropertyOptional,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { Type } from "class-transformer";
import { ArrayMaxSize, IsArray, IsObject, IsOptional, IsString, IsUUID, Matches, MaxLength, ValidateNested } from "class-validator";
import { SessionService } from "../session.service";
import { IdentityErrorBodyDto } from "../dto/auth.dto";
import { assertBrowserMutation, type BrowserMutationInput } from "../oidc/browser-session";
import { isTrustedSecureChannel } from "../oidc/edge-trust";
import { SECURE_PASSWORD_CHANNEL_HEADER } from "../secure-password-channel";
import { IdentityConsentGuard } from "../legal/identity-consent";
import { consentForCompanyFile, ForeignCompanyService } from "./foreign-company.service";
import { FOREIGN_COMPANY_FILES, type ForeignCompanyFile } from "./foreign-company.status";
import { KycService } from "./kyc.service";
import { VISUAL_KYC_VIDEO_MAX_BYTES } from "./finnotech-kyc.client";
import { IDENTITY_DOCUMENT_TRANSPORT_BYTES } from "./identity-documents";
import { IdentityFileSlotGuard, SignedInUploadGuard } from "./upload.guard";

class CompleteMobilePossessionDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  challengeId!: string;

  @ApiProperty({ example: "123456" })
  @IsString()
  @Matches(/^\d{6}$/)
  code!: string;
}

class StartOwnershipDto {
  @ApiPropertyOptional({ description: "Company accounts only: the Iranian mobile of the person named as CEO", example: "09120000001" })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  mobile?: string;
}

class PassportDto {
  @ApiProperty({ description: "ISO 3166-1 alpha-2", example: "DE" })
  @IsString()
  @MaxLength(2)
  countryOfIssuance!: string;

  @ApiProperty({ example: "C01X00T47" })
  @IsString()
  @MaxLength(32)
  passportNumber!: string;

  @ApiProperty({ description: "Full name as printed in the passport", example: "ERIKA MUSTERMANN" })
  @IsString()
  @MaxLength(200)
  legalName!: string;

  @ApiProperty({ type: [String], description: "Every nationality, ISO 3166-1 alpha-2, one to five, none of them IR (400 IRANIAN_PATH_REQUIRED)", example: ["DE"] })
  @IsArray()
  @ArrayMaxSize(5)
  @IsString({ each: true })
  @MaxLength(2, { each: true })
  nationalities!: string[];

  @ApiProperty({ description: "Gregorian date YYYY-MM-DD", example: "1990-05-20" })
  @IsString()
  @MaxLength(10)
  birthDate!: string;

  @ApiProperty({ description: "Last day of validity, Gregorian date YYYY-MM-DD; not before today in Tehran", example: "2034-01-31" })
  @IsString()
  @MaxLength(10)
  expiresOn!: string;
}

class CompanyVerificationDto {
  @ApiProperty({ description: "Company national ID (شناسه ملی), 11 digits; sent as companyId and legalId", example: "10101010101" })
  @IsString()
  @Matches(/^\d{11}$/)
  companyNationalId!: string;

  @ApiProperty({ description: "Registered CEO national code, 10 digits", example: "0012345678" })
  @IsString()
  @Matches(/^\d{10}$/)
  ceoNationalCode!: string;
}

class ForeignCompanyDto {
  @ApiPropertyOptional({ description: "Registered name as printed in the registration document", example: "Synthetic Trading GmbH" })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  registeredName?: string;

  @ApiPropertyOptional({ description: "Registration number as printed", example: "HRB 12345" })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  registrationNumber?: string;

  @ApiPropertyOptional({ description: "The register or authority as printed; free text", example: "Amtsgericht Hamburg" })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  registrationAuthority?: string;

  @ApiPropertyOptional({ type: PassportDto, description: "Passport of the person registered as the CEO" })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => PassportDto)
  ceoPassport?: PassportDto;
}
const FOREIGN_COMPANY_FILE_NAMES = Object.fromEntries(Object.keys(FOREIGN_COMPANY_FILES).map((name) => [name, name]));

class VisualKycFormDto {
  @ApiProperty({ type: "string", format: "binary", description: "Live video, at most 5 MB (D-118)" })
  video!: unknown;

  @ApiProperty({ description: "Jalali birth date yyyy/mm/dd", example: "1371/06/18" })
  birthDate!: string;

  @ApiProperty({ description: "National card serial number" })
  serialNumber!: string;
}

const MUTATION_HEADERS = [
  ApiCookieAuth("__Host-hamsu_session"),
  ApiHeader({ name: "x-hamsu-csrf", required: true }),
];

function apply(...decorators: MethodDecorator[]): MethodDecorator {
  return (target, key, descriptor) => {
    for (const d of decorators) d(target, key, descriptor);
  };
}

/**
 * Applicant verification steps (Main plane). Cookie session + CSRF + allowed Origin
 * on every mutation (D-134 / D-136). No step approves a case or unlocks participation.
 */
@ApiTags("verification")
@Controller("api/v1/auth/verification")
export class KycController {
  constructor(
    private readonly kyc: KycService,
    private readonly sessions: SessionService,
    private readonly foreignCompanies: ForeignCompanyService,
  ) {}

  private async userFor(input: BrowserMutationInput): Promise<string> {
    const sessionId = assertBrowserMutation(input);
    const session = await this.sessions.loadActiveSession(sessionId);
    if (!session) {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Session invalid" });
    }
    return session.userAccountId;
  }

  @Post("mobile-ownership/start")
  @HttpCode(200)
  @apply(...MUTATION_HEADERS)
  @ApiOperation({
    summary: "Iranian KYC step 1: national-ID / mobile ownership match (Shahkar)",
    description: "For a company account the person is the CEO named in the company submission, who gives their own mobile here. TOO_MANY_ATTEMPTS (429): five numbers did not match within 24 hours, or ten questions were asked. SUBMISSION_IN_PROGRESS (409): one is running. CONSENT_REQUIRED (409), CONSENT_NOT_AVAILABLE (503): the consent text of the video step comes before a new match. "
      + "Ownership match only. It does not verify possession and does not approve identity.",
  })
  @ApiOkResponse({ description: "{ ownershipMatchStatus: matched | mismatched | indeterminate | technical_failure }" })
  @ApiUnauthorizedResponse({ type: IdentityErrorBodyDto })
  @ApiServiceUnavailableResponse({ type: IdentityErrorBodyDto, description: "PROVIDER_NOT_ENABLED" })
  async startOwnership(
    @Body() body?: StartOwnershipDto,
    @Headers("cookie") cookieHeader?: string,
    @Headers("x-hamsu-csrf") csrfHeader?: string,
    @Headers("origin") origin?: string,
    @Headers("referer") referer?: string,
  ) {
    const userId = await this.userFor({ cookieHeader, csrfHeader, origin, referer });
    return this.kyc.startOwnershipMatch(userId, body?.mobile);
  }

  @Post("mobile-possession/start")
  @HttpCode(200)
  @apply(...MUTATION_HEADERS)
  @ApiOperation({
    summary: "Iranian KYC step 2: send an SMS code to the matched mobile",
    description: "Hamsu generates, hashes and verifies the code. Delivery acceptance is not possession. notification-service sends it. SMS_NOT_SENT: nothing was sent. On Test/Stage 409 IDENTITY_TEST_CLOSED without an open window of the account, IDENTITY_TEST_CODES_USED after two codes in 30 days.",
  })
  @ApiOkResponse({ description: "{ sendOutcome: accepted | unknown, challengeId, expiresAt, resendAvailableAt } or { alreadyVerified: true }" })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  @ApiServiceUnavailableResponse({ type: IdentityErrorBodyDto })
  async startPossession(
    @Headers("cookie") cookieHeader?: string,
    @Headers("x-hamsu-csrf") csrfHeader?: string,
    @Headers("origin") origin?: string,
    @Headers("referer") referer?: string,
  ) {
    const userId = await this.userFor({ cookieHeader, csrfHeader, origin, referer });
    return this.kyc.startMobilePossession(userId);
  }

  @Post("mobile-possession/complete")
  @HttpCode(200)
  @apply(...MUTATION_HEADERS)
  @ApiOperation({ summary: "Iranian KYC step 2: verify the SMS code (mobile possession)" })
  @ApiOkResponse({ description: "{ accessVerified: true }" })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  async completePossession(
    @Body() body: CompleteMobilePossessionDto,
    @Headers("cookie") cookieHeader?: string,
    @Headers("x-hamsu-csrf") csrfHeader?: string,
    @Headers("origin") origin?: string,
    @Headers("referer") referer?: string,
  ) {
    const userId = await this.userFor({ cookieHeader, csrfHeader, origin, referer });
    return this.kyc.completeMobilePossession(userId, body.challengeId, body.code);
  }

  @Post("iranian/visual-kyc")
  @HttpCode(200)
  @apply(...MUTATION_HEADERS)
  @UseGuards(SignedInUploadGuard, IdentityConsentGuard("identity_video"))
  @UseInterceptors(
    // No storage option: the Nest/multer default keeps the upload in memory, never on disk.
    FileInterceptor("video", {
      limits: { fileSize: VISUAL_KYC_VIDEO_MAX_BYTES, files: 1, fields: 4 },
    }),
  )
  @ApiConsumes("multipart/form-data")
  @ApiBody({ type: VisualKycFormDto })
  @ApiOperation({
    summary: "Iranian KYC step 3: Visual KYC live video (D-118)",
    description:
      "HTTPS edge only. CONSENT_REQUIRED (409), CONSENT_NOT_AVAILABLE (503): the consent text of this step comes first. Provider scores are stored as evidence and the case goes to human review (D-119). " +
      "Provider failure is temporary unavailability, not rejection (D-120): VISUAL_KYC_TEMPORARILY_UNAVAILABLE, or VISUAL_KYC_CLOSED_HOURS between about 23:00 and 07:00 (503). " +
      "VISUAL_KYC_NOT_COMPARED (422): the provider refused the details, nothing is stored about the person. SUBMISSION_IN_PROGRESS (409), TOO_MANY_ATTEMPTS (429): ten a day.",
  })
  @ApiOkResponse({ description: "{ caseStatus: under_review | in_progress }. in_progress: a company account whose board listing did not finish yet" })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  @ApiConflictResponse({ type: IdentityErrorBodyDto })
  @ApiServiceUnavailableResponse({ type: IdentityErrorBodyDto })
  async visualKyc(
    @UploadedFile() video: { buffer: Buffer; mimetype: string; originalname: string } | undefined,
    @Body() body: { birthDate?: unknown; serialNumber?: unknown },
    @Headers(SECURE_PASSWORD_CHANNEL_HEADER) secureChannel?: string,
    @Headers("x-hamsu-edge-auth") edgeAuth?: string,
    @Headers("cookie") cookieHeader?: string,
    @Headers("x-hamsu-csrf") csrfHeader?: string,
    @Headers("origin") origin?: string,
    @Headers("referer") referer?: string,
  ) {
    if (!isTrustedSecureChannel(secureChannel, edgeAuth)) {
      throw new BadRequestException({ code: "SECURE_CHANNEL_REQUIRED", message: "Visual KYC requires a secure connection" });
    }
    const userId = await this.userFor({ cookieHeader, csrfHeader, origin, referer });
    if (!video || typeof body?.birthDate !== "string" || typeof body?.serialNumber !== "string") {
      throw new BadRequestException({ code: "VALIDATION", message: "Video, birth date and card serial are required" });
    }
    return this.kyc.submitVisualKyc(userId, {
      video: video.buffer,
      contentType: video.mimetype,
      filename: video.originalname,
      birthDate: body.birthDate.trim(),
      serialNumber: body.serialNumber,
    });
  }

  @Post("non-iranian/passport")
  @HttpCode(200)
  @apply(...MUTATION_HEADERS)
  @ApiOperation({
    summary: "Non-Iranian identity: record passport and request support review",
    description: "Country + passport number must be unique among current passports. An expired passport is refused (400 PASSPORT_EXPIRED). CONSENT_REQUIRED (409), CONSENT_NOT_AVAILABLE (503): the consent text of the passport step comes first. The image follows on its own route. Review is manual.",
  })
  @ApiOkResponse({ description: "{ identityStatus, mobileStatus }" })
  @ApiConflictResponse({ type: IdentityErrorBodyDto })
  async passport(
    @Body() body: PassportDto,
    @Headers("cookie") cookieHeader?: string,
    @Headers("x-hamsu-csrf") csrfHeader?: string,
    @Headers("origin") origin?: string,
    @Headers("referer") referer?: string,
  ) {
    const userId = await this.userFor({ cookieHeader, csrfHeader, origin, referer });
    return this.kyc.submitPassport(userId, body);
  }

  @Post("non-iranian/passport/image")
  @HttpCode(200)
  @apply(...MUTATION_HEADERS)
  @UseGuards(SignedInUploadGuard, IdentityConsentGuard("passport"), IdentityFileSlotGuard)
  @UseInterceptors(
    // No storage option: the upload stays in memory, never on disk.
    FileInterceptor("image", { limits: { fileSize: IDENTITY_DOCUMENT_TRANSPORT_BYTES, files: 1, fields: 0 } }),
  )
  @ApiConsumes("multipart/form-data")
  @ApiBody({ schema: { type: "object", required: ["image"], properties: { image: { type: "string", format: "binary" } } } })
  @ApiOperation({
    summary: "Non-Iranian identity: the image of the submitted passport",
    description:
      "HTTPS edge only. PDF, JPG or PNG, at most 10,485,760 bytes; name, declared type and content must agree. The file is kept " +
      "privately and stays in quarantine until it is scanned. CONSENT_REQUIRED (409), CONSENT_NOT_AVAILABLE (503): as for the video. No route returns it. PASSPORT_REQUIRED (409): the passport details " +
      "come first. DOCUMENT_TYPE_NOT_ALLOWED, DOCUMENT_TOO_LARGE, DOCUMENT_UNREADABLE, DOCUMENT_IMAGE_TOO_LARGE, " +
      "DOCUMENT_TOO_MANY_PAGES, DOCUMENT_PROTECTED, DOCUMENT_ACTIVE_CONTENT (422). DOCUMENT_STORAGE_UNAVAILABLE (503): no file is taken " +
      "while the store or the virus scanner is not configured. UPLOAD_BUSY (503): one file per account and a few in all at once.",
  })
  @ApiOkResponse({ description: "{ scanStatus: pending }" })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  @ApiConflictResponse({ type: IdentityErrorBodyDto })
  @ApiServiceUnavailableResponse({ type: IdentityErrorBodyDto })
  async passportImage(
    @UploadedFile() image: { buffer: Buffer; mimetype: string; originalname: string } | undefined,
    @Headers(SECURE_PASSWORD_CHANNEL_HEADER) secureChannel?: string,
    @Headers("x-hamsu-edge-auth") edgeAuth?: string,
    @Headers("cookie") cookieHeader?: string,
    @Headers("x-hamsu-csrf") csrfHeader?: string,
    @Headers("origin") origin?: string,
    @Headers("referer") referer?: string,
  ) {
    if (!isTrustedSecureChannel(secureChannel, edgeAuth)) {
      throw new BadRequestException({ code: "SECURE_CHANNEL_REQUIRED", message: "A passport image requires a secure connection" });
    }
    const userId = await this.userFor({ cookieHeader, csrfHeader, origin, referer });
    if (!image?.buffer.length) throw new BadRequestException({ code: "VALIDATION", message: "The image is required", field: "image" });
    return this.kyc.submitPassportImage(userId, { bytes: image.buffer, declaredType: image.mimetype, filename: image.originalname });
  }

  @Post("company/submit")
  @HttpCode(200)
  @apply(...MUTATION_HEADERS)
  @ApiOperation({
    summary: "Corporate verification: provider-backed KYB lookups for human review",
    description:
      "Legal-entity operators only. Runs Finnotech company information, board members, member match " +
      "and authorized signatories as separate checks on the company_kyb, ceo_kyc and authority cases. A service that is not " +
      "available holds back its own case only and is named in servicesNotAvailable; 503 PROVIDER_NOT_ENABLED when none can run. " +
      "CONSENT_REQUIRED (409), CONSENT_NOT_AVAILABLE (503): the consent text of the company step comes first. SUBMISSION_IN_PROGRESS (409): one is running. TOO_MANY_ATTEMPTS (429): ten a day. " +
      "Results are evidence for review; no case is approved and participation stays blocked (D-138).",
  })
  @ApiOkResponse({ description: "{ companyKybStatus, ceoStatus, authorityStatus, temporarilyUnavailable, servicesNotAvailable: (companyInfo | boardMembers | authorizedSignatories)[] }" })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  @ApiConflictResponse({ type: IdentityErrorBodyDto })
  @ApiServiceUnavailableResponse({ type: IdentityErrorBodyDto })
  async company(
    @Body() body: CompanyVerificationDto,
    @Headers("cookie") cookieHeader?: string,
    @Headers("x-hamsu-csrf") csrfHeader?: string,
    @Headers("origin") origin?: string,
    @Headers("referer") referer?: string,
  ) {
    const userId = await this.userFor({ cookieHeader, csrfHeader, origin, referer });
    return this.kyc.submitCompanyVerification(userId, body);
  }

  @Post("company/foreign/submit")
  @HttpCode(200)
  @apply(...MUTATION_HEADERS)
  @ApiOperation({
    summary: "Foreign company: what it states, for a person's review",
    description:
      "Legal-entity operators whose company is registered outside Iran. No Iranian identifier and no provider call. Opens the " +
      "company_kyb, ceo_kyc and authority cases, or sends a returned one again. Every field is needed the first time; later, a field that is left out stays as submitted. The files follow on their own route. " +
      "COMPANY_PATH_MISMATCH: an Iranian company. CEO_STEP_NOT_AVAILABLE: the step for a CEO with Iranian nationality is not built yet. " +
      "IDENTIFIERS_LOCKED: a value of a case that is closed to the applicant was changed. PASSPORT_EXPIRED, IRANIAN_PATH_REQUIRED (400). " +
      "CONSENT_REQUIRED (409), CONSENT_NOT_AVAILABLE (503): the company's details need the consent of the company files, the CEO's passport that of the passport step.",
  })
  @ApiOkResponse({ description: "{ companyKybStatus, ceoStatus, authorityStatus }" })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  @ApiConflictResponse({ type: IdentityErrorBodyDto })
  async foreignCompany(
    @Body() body: ForeignCompanyDto,
    @Headers("cookie") cookieHeader?: string,
    @Headers("x-hamsu-csrf") csrfHeader?: string,
    @Headers("origin") origin?: string,
    @Headers("referer") referer?: string,
  ) {
    const userId = await this.userFor({ cookieHeader, csrfHeader, origin, referer });
    return this.foreignCompanies.submit(userId, body);
  }

  @Post("company/foreign/files/:file")
  @HttpCode(200)
  @apply(...MUTATION_HEADERS)
  @UseGuards(SignedInUploadGuard, IdentityConsentGuard((params) => consentForCompanyFile(String(params.file))), IdentityFileSlotGuard)
  @UseInterceptors(
    // No storage option: the upload stays in memory, never on disk.
    FileInterceptor("file", { limits: { fileSize: IDENTITY_DOCUMENT_TRANSPORT_BYTES, files: 1, fields: 0 } }),
  )
  @ApiConsumes("multipart/form-data")
  @ApiParam({ name: "file", enum: Object.keys(FOREIGN_COMPANY_FILES) })
  @ApiBody({ schema: { type: "object", required: ["file"], properties: { file: { type: "string", format: "binary" } } } })
  @ApiOperation({
    summary: "Foreign company: registration document, CEO passport image or evidence of signing authority",
    description:
      "The same limits, scan, consent and refusals as the passport image. One file of each kind per submission; a second one only when " +
      "the scan refused the first. COMPANY_DETAILS_REQUIRED (409): the details come first. No route returns a file.",
  })
  @ApiOkResponse({ description: "{ scanStatus: pending }" })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  @ApiConflictResponse({ type: IdentityErrorBodyDto })
  @ApiServiceUnavailableResponse({ type: IdentityErrorBodyDto })
  async foreignCompanyFile(
    @Param("file", new ParseEnumPipe(FOREIGN_COMPANY_FILE_NAMES)) name: ForeignCompanyFile,
    @UploadedFile() file: { buffer: Buffer; mimetype: string; originalname: string } | undefined,
    @Headers(SECURE_PASSWORD_CHANNEL_HEADER) secureChannel?: string,
    @Headers("x-hamsu-edge-auth") edgeAuth?: string,
    @Headers("cookie") cookieHeader?: string,
    @Headers("x-hamsu-csrf") csrfHeader?: string,
    @Headers("origin") origin?: string,
    @Headers("referer") referer?: string,
  ) {
    if (!isTrustedSecureChannel(secureChannel, edgeAuth)) {
      throw new BadRequestException({ code: "SECURE_CHANNEL_REQUIRED", message: "A company file requires a secure connection" });
    }
    const userId = await this.userFor({ cookieHeader, csrfHeader, origin, referer });
    if (!file?.buffer.length) throw new BadRequestException({ code: "VALIDATION", message: "The file is required", field: "file" });
    return this.foreignCompanies.submitFile(userId, name, { bytes: file.buffer, declaredType: file.mimetype, filename: file.originalname });
  }
}
