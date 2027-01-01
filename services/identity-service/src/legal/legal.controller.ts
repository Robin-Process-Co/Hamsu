import { Body, Controller, Get, Header, Headers, HttpCode, NotFoundException, Post, Query, UnauthorizedException } from "@nestjs/common";
import {
  ApiBadRequestResponse, ApiConflictResponse, ApiCookieAuth, ApiHeader, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { Equals, IsBoolean, IsIn, IsOptional, IsUUID, Matches } from "class-validator";
import { IdentityErrorBodyDto } from "../dto/auth.dto";
import { assertBrowserMutation, browserSessionId } from "../oidc/browser-session";
import { registrationLimited } from "../registration-limit";
import { SessionService } from "../session.service";
import { IDENTITY_CONSENT_KINDS, IdentityConsentService, type ConsentLanguage, type IdentityConsentKind } from "./identity-consent";
import {
  LEGAL_TEXT_KINDS, acceptLegalText, legalAcceptances, legalText, legalTextVersions, ownTestText, type LegalLanguage, type LegalTextKind,
} from "./legal-text";

const VERSION = /^[1-9][0-9]{0,8}$/;

class LegalTextKindDto {
  @ApiProperty({ enum: LEGAL_TEXT_KINDS })
  @IsIn(LEGAL_TEXT_KINDS)
  kind!: LegalTextKind;
}

class LegalTextQueryDto extends LegalTextKindDto {
  @ApiPropertyOptional({ example: "1", description: "An earlier published version; without it the one in force" })
  @IsOptional()
  @Matches(VERSION)
  version?: string;
}

class AcceptLegalTextDto extends LegalTextKindDto {
  @ApiProperty({ example: "1", description: "The version whose text was shown" })
  @Matches(VERSION)
  version!: string;

  @ApiProperty({ enum: ["fa", "en"], description: "The language in which it was read" })
  @IsIn(["fa", "en"])
  language!: LegalLanguage;

  @ApiPropertyOptional({ type: Boolean, description: "true for a test text (D-362), as the answer of GET says; left out counts as false" })
  @IsOptional()
  // Not typed as a boolean: the application's pipe would turn every word into `true`.
  @IsBoolean()
  test?: unknown;

  @ApiProperty({ enum: [true], description: "The person ticked the box" })
  // Not typed as a boolean: the application's pipe would turn every word into `true`.
  @Equals(true)
  accepted!: unknown;
}

class OwnLegalTextQueryDto extends LegalTextKindDto {
  @ApiProperty({ example: "1" })
  @Matches(VERSION)
  version!: string;

  @ApiProperty({ enum: ["true"], description: "Only test texts are read here; a real one is public" })
  @IsIn(["true"])
  test!: unknown;
}

class ConsentQueryDto {
  @ApiProperty({ enum: IDENTITY_CONSENT_KINDS })
  @IsIn(IDENTITY_CONSENT_KINDS)
  kind!: IdentityConsentKind;
}

class AcceptConsentDto extends ConsentQueryDto {
  @ApiProperty({ format: "uuid", description: "The version whose text was shown" })
  @IsUUID()
  versionId!: string;

  @ApiProperty({ enum: ["fa", "en"], description: "The language in which it was read" })
  @IsIn(["fa", "en"])
  language!: ConsentLanguage;

  @ApiProperty({ enum: [true], description: "The person ticked the box" })
  // Not typed as a boolean: the application's pipe would turn every word into `true`.
  @Equals(true)
  accepted!: unknown;
}

/** The account of a browser session; 401 without one. */
export async function accountOf(sessions: SessionService, sessionId: string): Promise<string> {
  const session = await sessions.loadActiveSession(sessionId);
  if (!session) throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Session invalid" });
  return session.userAccountId;
}

/** Public: a person reads these texts before there is an account. */
@ApiTags("legal")
@Controller("api/v1/auth/legal-text")
export class LegalTextController {
  @Get()
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "The published privacy policy or terms in force" })
  @ApiOkResponse({ description: "{ kind, version: null | { version, validFrom, sections: { fa: [{ title, paragraphs }], en: […] } } }. null: nothing is published. testRegistrationOnly: on Test/Stage only the mailboxes of the test can register, with the test texts of register/texts, which are never shown here (D-362)" })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  @ApiNotFoundResponse({ type: IdentityErrorBodyDto, description: "LEGAL_TEXT_NOT_FOUND: the version that was asked for is not published or not in effect yet" })
  async read(@Query() { kind, version }: LegalTextQueryDto) {
    const text = await legalText(kind, version);
    if (version && !text) throw new NotFoundException({ code: "LEGAL_TEXT_NOT_FOUND", message: "No such version" });
    return { kind, version: text, testRegistrationOnly: registrationLimited() };
  }

  @Get("versions")
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "The versions of a text that have come into effect, newest first" })
  @ApiOkResponse({ description: "{ kind, versions: [{ version, validFrom }] }" })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  async versions(@Query() { kind }: LegalTextKindDto) {
    return { kind, versions: await legalTextVersions(kind) };
  }
}

/** Main plane. Terms and privacy policy of a signed-in account. */
@ApiTags("legal")
@ApiCookieAuth("__Host-hamsu_session")
@ApiUnauthorizedResponse({ type: IdentityErrorBodyDto })
@Controller("api/v1/auth/legal-acceptance")
export class LegalAcceptanceController {
  constructor(private readonly sessions: SessionService) {}

  @Get()
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "The texts this account accepted, and those it still has to accept" })
  @ApiOkResponse({ description: "{ due: [{ kind, version, test }], accepted: [{ id, kind, version, language, test, acceptedAt }] }. due is empty while nothing is published. test: a test text of Test/Stage, asked only of an account that was registered with one (D-362)" })
  async read(@Headers("cookie") cookieHeader?: string) {
    return legalAcceptances(await accountOf(this.sessions, browserSessionId(cookieHeader)));
  }

  @Get("text")
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "The words of a test text that this account accepted or has to accept (D-362)" })
  @ApiOkResponse({ description: "{ kind, test: true, version: { version, validFrom, sections } }" })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  @ApiNotFoundResponse({ type: IdentityErrorBodyDto, description: "LEGAL_TEXT_NOT_FOUND" })
  async text(@Query() { kind, version }: OwnLegalTextQueryDto, @Headers("cookie") cookieHeader?: string) {
    const text = await ownTestText(await accountOf(this.sessions, browserSessionId(cookieHeader)), kind, version);
    if (!text) throw new NotFoundException({ code: "LEGAL_TEXT_NOT_FOUND", message: "No such version" });
    return { kind, test: true as const, version: text };
  }

  @Post()
  @HttpCode(200)
  @ApiHeader({ name: "x-hamsu-csrf", required: true })
  @ApiOperation({
    summary: "Accept a text in force",
    description: "Recorded once per account and version, with the language. While a text is due, the participation context refuses new activity with LEGAL_TEXT_NOT_ACCEPTED; sign-in, support and existing obligations stay open.",
  })
  @ApiOkResponse({ description: "{ kind, version, test, acceptedAt }; for a repetition the time of the first acceptance" })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  @ApiConflictResponse({ type: IdentityErrorBodyDto, description: "LEGAL_TEXT_CHANGED: another version is in force, or `test` does not fit the account" })
  async accept(
    @Body() body: AcceptLegalTextDto,
    @Headers("cookie") cookieHeader?: string,
    @Headers("x-hamsu-csrf") csrfHeader?: string,
    @Headers("origin") origin?: string,
    @Headers("referer") referer?: string,
  ) {
    const account = await accountOf(this.sessions, assertBrowserMutation({ cookieHeader, csrfHeader, origin, referer }));
    return acceptLegalText(account, { kind: body.kind, version: body.version, language: body.language, test: body.test === true });
  }
}

/** Main plane. Cookie session; CSRF and an allowed Origin on the acceptance (D-134 / D-136). */
@ApiTags("verification")
@ApiCookieAuth("__Host-hamsu_session")
@ApiUnauthorizedResponse({ type: IdentityErrorBodyDto })
@Controller("api/v1/auth/verification/identity-consent")
export class IdentityConsentController {
  constructor(
    private readonly consents: IdentityConsentService,
    private readonly sessions: SessionService,
  ) {}

  @Get()
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "The consent text of an identity step, and whether this account accepted it" })
  @ApiOkResponse({ description: "{ kind, version: null | { id, number, textFa, textEn, checkboxFa, checkboxEn, privacyPolicy: { version } }, acceptedAt | null }. version null: the step is not open" })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  async current(@Query() { kind }: ConsentQueryDto, @Headers("cookie") cookieHeader?: string) {
    return this.consents.current(await accountOf(this.sessions, browserSessionId(cookieHeader)), kind);
  }

  @Get("accepted")
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "The consent texts this account accepted, word for word" })
  @ApiOkResponse({ description: "{ accepted: [{ kind, number, language, acceptedAt, text, checkbox, privacyPolicy: { version } }] }, newest first" })
  async accepted(@Headers("cookie") cookieHeader?: string) {
    return this.consents.accepted(await accountOf(this.sessions, browserSessionId(cookieHeader)));
  }

  @Post()
  @HttpCode(200)
  @ApiHeader({ name: "x-hamsu-csrf", required: true })
  @ApiOperation({
    summary: "Accept the shown consent text",
    description: "Recorded once per account and version, with the language, the hash of the shown text and the version of the privacy policy. Until then the upload of that step is refused: 409 CONSENT_REQUIRED, or 503 CONSENT_NOT_AVAILABLE while no text is published.",
  })
  @ApiOkResponse({ description: "{ kind, acceptedAt }; for a repetition the time of the first acceptance" })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  @ApiConflictResponse({ type: IdentityErrorBodyDto, description: "CONSENT_VERSION_CHANGED" })
  async accept(
    @Body() body: AcceptConsentDto,
    @Headers("cookie") cookieHeader?: string,
    @Headers("x-hamsu-csrf") csrfHeader?: string,
    @Headers("origin") origin?: string,
    @Headers("referer") referer?: string,
  ) {
    return this.consents.accept(await accountOf(this.sessions, assertBrowserMutation({ cookieHeader, csrfHeader, origin, referer })), body);
  }
}
