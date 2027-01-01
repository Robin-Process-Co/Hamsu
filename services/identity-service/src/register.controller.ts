import { Body, Controller, Get, Header, Headers, HttpCode, Post, Query, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from "@nestjs/swagger";
import {
  assertSecurePasswordChannel,
  SECURE_PASSWORD_CHANNEL_HEADER,
} from "./secure-password-channel";
import { IdentityErrorBodyDto } from "./dto/auth.dto";
import {
  DuplicateIdentifierErrorDto,
  RegistrationTextsDto,
  SetRegistrationPasswordDto,
  StartRegistrationDto,
  StartRegistrationResponseDto,
  VerifyRegistrationEmailOtpDto,
  VerifyRegistrationEmailOtpResponseDto,
} from "./dto/registration.dto";
import { AuthenticatedSessionResponseDto } from "./dto/session-tokens.dto";
import {
  readRegistrationContinuationFromHttp,
  setRegistrationPasswordFromHttp,
  verifyRegistrationFromHttp,
} from "./registration-http";
import { RegistrationService } from "./registration.service";

/**
 * Registration under `/api/v1/auth/register/*` (user-registration-authentication.md §4).
 * Passport collection remains verification-stage for non-Iranian individuals (§2.3) — not initial start fields.
 */
@ApiTags("auth-register")
@Controller("api/v1/auth/register")
export class RegisterController {
  constructor(private readonly registration: RegistrationService) {}

  @Post("texts")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "The test texts for a test mailbox, on Test/Stage only (D-362)",
    description: "A POST, so the address stands in no URL. The address is neither stored nor looked up. Its versions are the ones that `start` needs.",
  })
  @ApiOkResponse({ description: "{ test: true, terms: { version, validFrom, sections }, privacy: { version, validFrom, sections } }" })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  @ApiForbiddenResponse({ type: IdentityErrorBodyDto, description: "REGISTRATION_TEST_ONLY" })
  @ApiNotFoundResponse({ type: IdentityErrorBodyDto, description: "LEGAL_TEXT_NOT_FOUND: not Test/Stage" })
  @ApiServiceUnavailableResponse({ type: IdentityErrorBodyDto, description: "LEGAL_TEXT_NOT_PUBLISHED: the two test texts are not both in force" })
  texts(@Body() body: RegistrationTextsDto) {
    return this.registration.texts(body.email);
  }

  @Post("start")
  @ApiOperation({
    summary: "Start registration",
    description:
      "Category + initial fields + terms; uniqueness §3 (duplicate → recovery paths); email OTP §4.1. Public endpoint. LEGAL_TEXT_NOT_PUBLISHED (503): the terms or the privacy policy is not published, so nobody registers. LEGAL_TEXT_CHANGED (409): the shown versions are not the ones in force. The password step checks both again. REGISTRATION_TEST_ONLY (403), on Test/Stage only: the address is not one of the test mailboxes.",
  })
  @ApiOkResponse({ type: StartRegistrationResponseDto })
  @ApiForbiddenResponse({ type: IdentityErrorBodyDto })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  @ApiConflictResponse({ type: DuplicateIdentifierErrorDto })
  start(@Body() body: StartRegistrationDto) {
    return this.registration.start(body);
  }

  @Get("continuation")
  @ApiOperation({
    summary: "Read the server-authorized registration step",
    description:
      "Password creation requires the HttpOnly continuation cookie. A request id alone cannot authorize it.",
  })
  continuation(@Req() req: Request, @Query("request") request?: string) {
    return readRegistrationContinuationFromHttp(req, request);
  }

  @Post("verify-email-otp")
  @ApiOperation({
    summary: "Verify registration email OTP",
    description:
      "Purpose-bound `registration_email_otp` only (§4.1 / §5.2). A secure channel also sets the password continuation cookie.",
  })
  @ApiOkResponse({ type: VerifyRegistrationEmailOtpResponseDto })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  verifyEmailOtp(
    @Body() body: VerifyRegistrationEmailOtpDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return verifyRegistrationFromHttp(this.registration, body, req, res);
  }

  @Post("set-password")
  @ApiOperation({
    summary: "Set password and establish initial session",
    description:
      "§4.1–§4.2 password policy; provisions main Keycloak user; stores tokens on the server and sets the opaque session cookie (D-136). No second email OTP.",
  })
  @ApiOkResponse({ type: AuthenticatedSessionResponseDto })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  @ApiConflictResponse({ type: IdentityErrorBodyDto })
  @ApiHeader({
    name: "X-Hamsu-Registration-Secure",
    required: true,
    description: "Must be 1, set by the main-plane HTTPS edge.",
  })
  setPassword(
    @Headers(SECURE_PASSWORD_CHANNEL_HEADER) secureChannel: string | undefined,
    @Headers("x-hamsu-edge-auth") edgeAuth: string | undefined,
    @Body() body: SetRegistrationPasswordDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    assertSecurePasswordChannel(secureChannel, edgeAuth);
    return setRegistrationPasswordFromHttp(this.registration, body, req, res);
  }
}
