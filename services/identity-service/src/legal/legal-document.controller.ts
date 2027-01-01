import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req } from "@nestjs/common";
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiForbiddenResponse, ApiHeader, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiProperty,
  ApiPropertyOptional, ApiTags,
} from "@nestjs/swagger";
import { IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf } from "class-validator";
import type { Request } from "express";
import { authorizeKeyedCommand } from "../admin-command";
import { IdentityErrorBodyDto } from "../dto/auth.dto";
import {
  LEGAL_DOCUMENT_KINDS, legalAcceptanceReport, legalDocumentText, legalDocuments, legalDocumentVersions, legalDraft, publishDraft, returnDraft, saveDraft,
  submitDraft, type LegalDocumentKind,
} from "./legal-document";
import { endTestRegistration } from "./legal-text";

class KindDto {
  @ApiProperty({ enum: LEGAL_DOCUMENT_KINDS })
  @IsIn(LEGAL_DOCUMENT_KINDS)
  kind!: LegalDocumentKind;
}

class VersionDto extends KindDto {
  @ApiProperty({ example: "1" })
  @Matches(/^[1-9][0-9]{0,8}$/)
  version!: string;
}

class RevisionQueryDto {
  @ApiPropertyOptional({ description: "An earlier revision; without it the newest" })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  revision?: number;
}

class SaveDraftDto extends KindDto {
  @ApiPropertyOptional({ format: "uuid", description: "The draft that was edited; left out only when there is no open draft" })
  @IsOptional()
  @IsUUID()
  draftId?: string;

  @ApiProperty({ description: "The revision that was edited; 0 when there is no open draft" })
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  baseRevision!: number;

  @ApiProperty({
    type: Object,
    description: "Terms and privacy: { fa: [{ title, paragraphs: [] }], en: […] }. Consent texts: { textFa, textEn, checkboxFa, checkboxEn }. May have empty places until it is submitted.",
  })
  @IsObject()
  content!: Record<string, unknown>;

  @ApiProperty({ type: String, nullable: true, example: "2027-01-10", description: "The first day in Tehran, or null while it is not decided" })
  @ValidateIf((body: SaveDraftDto) => body.validFrom !== null)
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  validFrom!: string | null;

  @ApiProperty({ type: Boolean, description: "Whether everybody is asked again. False only for a correction of wording in the terms or the privacy policy." })
  // Not typed as a boolean: the application's pipe would turn every word into `true`.
  @IsBoolean()
  requiresAcceptance!: unknown;

  @ApiProperty({ description: "What changed; operators see it" })
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  changeNote!: string;
}

class DraftStepDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  draftId!: string;

  @ApiProperty({ description: "The revision that the operator read" })
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  revision!: number;
}

class ReturnDraftDto extends DraftStepDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  reason!: string;
}

class EndTestTextsDto {
  @ApiProperty({ description: "Why registration on Test/Stage is ended; operators see it" })
  @IsString()
  @MaxLength(500)
  @Matches(/\S/)
  reason!: string;
}

class PublishDraftDto extends DraftStepDto {
  @ApiProperty({ description: "Where the owner's approval of this text is recorded" })
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  approvalReference!: string;

  @ApiProperty({ description: "Where the legal review of this text is recorded" })
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  legalReviewReference!: string;
}

/** Internal routes for the Admin backend, which checked the operator's permission. Not routed by the gateway. */
@ApiTags("identity-legal-documents")
@ApiBearerAuth("kycCommand")
@ApiHeader({ name: "x-admin-operator-token", required: true, description: "Operator token from the Admin backend (D-161)" })
@ApiHeader({ name: "x-admin-permission", required: true })
@ApiHeader({ name: "x-admin-super-admin", required: false, description: "'true' from the Admin backend when the session is its recorded Super Admin; counts only with the realm role in the operator token (D-352)" })
@Controller("internal/identity/legal-documents")
export class LegalDocumentController {
  @Get()
  @ApiOperation({ summary: "Every legal document with its open draft and current version", description: "legal_text:view." })
  async list(@Req() req: Request) {
    const { operatorId } = await authorizeKeyedCommand(req.headers, "legal_text.read", "read");
    return legalDocuments(operatorId);
  }

  @Get("versions")
  @ApiOperation({ summary: "Published versions of one document, with counts of acceptances", description: "legal_text:view. Counts only, no person." })
  async versions(@Req() req: Request, @Query() input: KindDto) {
    await authorizeKeyedCommand(req.headers, "legal_text.read", "read");
    return legalDocumentVersions(input.kind);
  }

  @Get("text")
  @ApiOperation({ summary: "The exact text of a published version", description: "legal_text:view. Also of a version that has not started or was replaced." })
  @ApiNotFoundResponse({ type: IdentityErrorBodyDto })
  async text(@Req() req: Request, @Query() input: VersionDto) {
    await authorizeKeyedCommand(req.headers, "legal_text.read", "read");
    return legalDocumentText(input.kind, input.version);
  }

  @Get("acceptance-report")
  @ApiOperation({ summary: "How many active accounts accepted the texts in force", description: "legal_text:view. Counts only; empty until both texts are in force." })
  async report(@Req() req: Request) {
    await authorizeKeyedCommand(req.headers, "legal_text.read", "read");
    return legalAcceptanceReport();
  }

  @Get("drafts/:draftId")
  @ApiOperation({ summary: "One draft with its text, revisions and history", description: "legal_text:view. isAuthor: the operator wrote a part of it or submitted it, and publishes it only as the Super Admin approving alone (D-352)." })
  @ApiNotFoundResponse({ type: IdentityErrorBodyDto })
  async draft(@Req() req: Request, @Param("draftId", ParseUUIDPipe) draftId: string, @Query() input: RevisionQueryDto) {
    const { operatorId } = await authorizeKeyedCommand(req.headers, "legal_text.read", "read");
    return legalDraft(operatorId, draftId, input.revision);
  }

  @Post("save")
  @HttpCode(200)
  @ApiOperation({
    summary: "Save a new revision of a draft",
    description: "legal_text:manage. One open draft for each document. A submitted or returned draft becomes a draft again. DRAFT_CHANGED (409): another draft is open, or somebody saved another revision.",
  })
  @ApiOkResponse({ description: "{ draftId, revision, status }" })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  @ApiConflictResponse({ type: IdentityErrorBodyDto })
  async save(@Req() req: Request, @Body() body: SaveDraftDto) {
    const { operatorId } = await authorizeKeyedCommand(req.headers, "legal_text.write", "sensitive");
    return saveDraft(operatorId, { ...body, draftId: body.draftId ?? undefined, requiresAcceptance: body.requiresAcceptance === true });
  }

  @Post("submit")
  @HttpCode(200)
  @ApiOperation({
    summary: "Submit a draft for approval",
    description:
      "legal_text:manage. 409: DRAFT_CHANGED, DRAFT_NOT_OPEN, DRAFT_INCOMPLETE, VALID_FROM_PASSED, VALID_FROM_TOO_EARLY (a published version starts later), " +
      "FIRST_VERSION_ASKS_EVERYBODY. For the test texts of Test/Stage (D-362) also TEST_LABEL_MISSING and, elsewhere, TEST_TEXTS_CLOSED.",
  })
  @ApiConflictResponse({ type: IdentityErrorBodyDto })
  async submit(@Req() req: Request, @Body() body: DraftStepDto) {
    const { operatorId } = await authorizeKeyedCommand(req.headers, "legal_text.write", "sensitive");
    return submitDraft(operatorId, body);
  }

  @Post("return")
  @HttpCode(200)
  @ApiOperation({ summary: "Return a submitted draft to its authors", description: "legal_text:publish. 409: DRAFT_CHANGED, DRAFT_NOT_SUBMITTED." })
  @ApiConflictResponse({ type: IdentityErrorBodyDto })
  async returnToAuthors(@Req() req: Request, @Body() body: ReturnDraftDto) {
    const { operatorId } = await authorizeKeyedCommand(req.headers, "legal_text.publish", "sensitive");
    return returnDraft(operatorId, body);
  }

  @Post("publish")
  @HttpCode(200)
  @ApiOperation({
    summary: "Approve and publish a submitted draft",
    description:
      "legal_text:publish, with the references to the owner's approval and the legal review. The published version never changes. 409: SECOND_PERSON_REQUIRED for " +
      "everybody who wrote or submitted it, except the Super Admin while the approval mode of legal_text is one (D-352), DRAFT_CHANGED, DRAFT_NOT_SUBMITTED, VALID_FROM_PASSED, VALID_FROM_TOO_EARLY, PRIVACY_NOT_PUBLISHED (consent texts), TEST_LABEL_MISSING and TEST_TEXTS_CLOSED (test texts).",
  })
  @ApiOkResponse({ description: "{ draftId, revision, status, version, validFrom }" })
  @ApiForbiddenResponse({ type: IdentityErrorBodyDto, description: "SUPER_ADMIN_ONLY for a test text; the refusals of the operator token" })
  @ApiConflictResponse({ type: IdentityErrorBodyDto })
  async publish(@Req() req: Request, @Body() body: PublishDraftDto) {
    const { operatorId, superAdmin } = await authorizeKeyedCommand(req.headers, "legal_text.publish", "sensitive");
    return publishDraft(operatorId, body, superAdmin);
  }

  @Post("end-test-texts")
  @HttpCode(200)
  @ApiOperation({
    summary: "End registration on Test/Stage at once",
    description:
      "legal_text:publish. Every test text published so far stops counting (D-362): nobody registers there and no registration code is sent or sent again. Accounts stay. " +
      "It opens again only when the Super Admin publishes both test texts anew. 409 TEST_TEXTS_CLOSED elsewhere.",
  })
  @ApiOkResponse({ description: "{ endedAt }" })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  @ApiConflictResponse({ type: IdentityErrorBodyDto })
  async endTestTexts(@Req() req: Request, @Body() body: EndTestTextsDto) {
    const { operatorId } = await authorizeKeyedCommand(req.headers, "legal_text.publish", "sensitive");
    return endTestRegistration(operatorId, body.reason.trim());
  }
}
