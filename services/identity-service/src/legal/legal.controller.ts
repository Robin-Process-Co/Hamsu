import { Body, Controller, Get, Header, Headers, HttpCode, Post, Query, UnauthorizedException } from "@nestjs/common";
import {
  ApiBadRequestResponse, ApiConflictResponse, ApiCookieAuth, ApiHeader, ApiOkResponse, ApiOperation, ApiProperty, ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { Equals, IsIn, IsUUID } from "class-validator";
import { IdentityErrorBodyDto } from "../dto/auth.dto";
import { assertBrowserMutation, browserSessionId } from "../oidc/browser-session";
import { SessionService } from "../session.service";
import { IDENTITY_CONSENT_KINDS, IdentityConsentService, type ConsentLanguage, type IdentityConsentKind } from "./identity-consent";
import { LEGAL_TEXT_KINDS, legalText, type LegalTextKind } from "./legal-text";

class LegalTextQueryDto {
  @ApiProperty({ enum: LEGAL_TEXT_KINDS })
  @IsIn(LEGAL_TEXT_KINDS)
  kind!: LegalTextKind;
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

/** Public: a person reads these texts before there is an account. */
@ApiTags("legal")
@Controller("api/v1/auth/legal-text")
export class LegalTextController {
  @Get()
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "The published privacy policy or terms in force" })
  @ApiOkResponse({ description: "{ kind, version: null | { version, validFrom, sections: { fa: [{ title, paragraphs }], en: […] } } }. null: nothing is published" })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  async read(@Query() { kind }: LegalTextQueryDto) {
    return { kind, version: await legalText(kind) };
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

  private async account(sessionId: string): Promise<string> {
    const session = await this.sessions.loadActiveSession(sessionId);
    if (!session) throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Session invalid" });
    return session.userAccountId;
  }

  @Get()
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "The consent text of an identity step, and whether this account accepted it" })
  @ApiOkResponse({ description: "{ kind, version: null | { id, number, textFa, textEn, checkboxFa, checkboxEn, privacyPolicy: { version } }, acceptedAt | null }. version null: the step is not open" })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  async current(@Query() { kind }: ConsentQueryDto, @Headers("cookie") cookieHeader?: string) {
    return this.consents.current(await this.account(browserSessionId(cookieHeader)), kind);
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
    return this.consents.accept(await this.account(assertBrowserMutation({ cookieHeader, csrfHeader, origin, referer })), body);
  }
}
