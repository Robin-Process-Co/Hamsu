import { Body, Controller, Get, Header, Headers, HttpCode, Post, UnauthorizedException } from "@nestjs/common";
import {
  ApiBadRequestResponse, ApiConflictResponse, ApiCookieAuth, ApiForbiddenResponse, ApiHeader, ApiOkResponse, ApiOperation,
  ApiProperty, ApiServiceUnavailableResponse, ApiTags, ApiTooManyRequestsResponse, ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { Equals, IsIn, IsString, IsUUID, Matches } from "class-validator";
import { IdentityErrorBodyDto } from "../dto/auth.dto";
import { assertBrowserMutation, browserSessionId, type BrowserMutationInput } from "../oidc/browser-session";
import { SessionService } from "../session.service";
import { UndertakingService, type UndertakingLanguage } from "./undertaking.service";

class StartAcceptanceDto {
  @ApiProperty({ format: "uuid", description: "The version whose text was shown" })
  @IsUUID()
  versionId!: string;

  @ApiProperty({ enum: ["fa", "en"], description: "The language in which it was read" })
  @IsIn(["fa", "en"])
  language!: UndertakingLanguage;

  @ApiProperty({ enum: ["accept"], description: "The person's explicit acceptance" })
  @Equals("accept")
  decision!: "accept";
}

class CompleteAcceptanceDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  requestId!: string;

  @ApiProperty({ example: "123456" })
  @IsString()
  @Matches(/^\d{6}$/)
  code!: string;
}

/** Main plane. Cookie session; CSRF and an allowed Origin on every change (D-134 / D-136). */
@ApiTags("undertaking")
@ApiCookieAuth("__Host-hamsu_session")
@ApiUnauthorizedResponse({ type: IdentityErrorBodyDto })
@Controller("api/v1/auth/undertakings/platform-fee")
export class UndertakingController {
  constructor(
    private readonly undertakings: UndertakingService,
    private readonly sessions: SessionService,
  ) {}

  private async account(sessionId: string): Promise<string> {
    const session = await this.sessions.loadActiveSession(sessionId);
    if (!session) throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Session invalid" });
    return session.userAccountId;
  }

  @Get()
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "The standing platform-fee undertaking in force, and whether this account's party accepted it (D-282)" })
  @ApiOkResponse({ description: "{ undertaking: { versionId, versionNumber, effectiveAt, text: { fa, en } } | null, acceptedAt | null }" })
  async current(@Headers("cookie") cookieHeader?: string) {
    return this.undertakings.current(await this.account(browserSessionId(cookieHeader)));
  }

  @Post("acceptance/start")
  @HttpCode(200)
  @ApiHeader({ name: "x-hamsu-csrf", required: true })
  @ApiOperation({
    summary: "Accept the shown version: sends a confirmation code of its own to the verified mobile number (D-198)",
    description: "Nothing is accepted until the code is confirmed. No other code confirms it, and the code is never sent by e-mail.",
  })
  @ApiOkResponse({ description: "{ alreadyAccepted: false, sendOutcome, requestId, expiresAt, resendAvailableAt } or { alreadyAccepted: true, acceptedAt }. sendOutcome is accepted or unknown; after unknown the code is valid if it arrives." })
  @ApiForbiddenResponse({ type: IdentityErrorBodyDto, description: "IDENTITY_NOT_VERIFIED, REPRESENTATIVE_NOT_AUTHORIZED, MOBILE_NOT_VERIFIED, SYNTHETIC_ACCOUNT_REQUIRED (D-362) and the other reasons of the participation context" })
  @ApiConflictResponse({ type: IdentityErrorBodyDto, description: "UNDERTAKING_VERSION_CHANGED" })
  @ApiTooManyRequestsResponse({ type: IdentityErrorBodyDto, description: "RATE_LIMITED, CHALLENGE_RESTRICTED" })
  @ApiServiceUnavailableResponse({ type: IdentityErrorBodyDto, description: "SMS_NOT_AVAILABLE, always for a test account, whose number is invented (D-362); SMS_NOT_SENT when it is certain that nothing was sent" })
  async start(
    @Body() body: StartAcceptanceDto,
    @Headers("cookie") cookieHeader?: string,
    @Headers("x-hamsu-csrf") csrfHeader?: string,
    @Headers("origin") origin?: string,
    @Headers("referer") referer?: string,
  ) {
    return this.undertakings.start(await this.mutating({ cookieHeader, csrfHeader, origin, referer }), body);
  }

  @Post("acceptance/complete")
  @HttpCode(200)
  @ApiHeader({ name: "x-hamsu-csrf", required: true })
  @ApiOperation({ summary: "Confirm the acceptance with the code" })
  @ApiOkResponse({ description: "{ acceptedAt }" })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  @ApiForbiddenResponse({ type: IdentityErrorBodyDto, description: "SYNTHETIC_ACCOUNT_REQUIRED (D-362), asked again here, and the reasons of the start" })
  @ApiConflictResponse({ type: IdentityErrorBodyDto, description: "UNDERTAKING_VERSION_CHANGED, UNDERTAKING_SIGNER_CHANGED" })
  @ApiTooManyRequestsResponse({ type: IdentityErrorBodyDto, description: "CHALLENGE_RESTRICTED" })
  async complete(
    @Body() body: CompleteAcceptanceDto,
    @Headers("cookie") cookieHeader?: string,
    @Headers("x-hamsu-csrf") csrfHeader?: string,
    @Headers("origin") origin?: string,
    @Headers("referer") referer?: string,
  ) {
    return this.undertakings.complete(await this.mutating({ cookieHeader, csrfHeader, origin, referer }), body);
  }

  private mutating(input: BrowserMutationInput): Promise<string> {
    return this.account(assertBrowserMutation(input));
  }
}
