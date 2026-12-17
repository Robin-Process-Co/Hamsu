import { Body, Controller, Headers, Post, Res } from "@nestjs/common";
import type { Response } from "express";
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
import {
  assertSecurePasswordChannel,
  SECURE_PASSWORD_CHANNEL_HEADER,
} from "./secure-password-channel";
import { IdentityErrorBodyDto } from "./dto/auth.dto";
import {
  DuplicateIdentifierErrorDto,
  SetRegistrationPasswordDto,
  StartRegistrationDto,
  StartRegistrationResponseDto,
  VerifyRegistrationEmailOtpDto,
  VerifyRegistrationEmailOtpResponseDto,
} from "./dto/registration.dto";
import { AuthenticatedSessionResponseDto } from "./dto/session-tokens.dto";
import { writeSessionCookies } from "./oidc/cookies";
import { RegistrationService } from "./registration.service";

/**
 * Registration under `/api/v1/auth/register/*` (user-registration-authentication.md §4).
 * Passport collection remains verification-stage for non-Iranian individuals (§2.3) — not initial start fields.
 */
@ApiTags("auth-register")
@Controller("api/v1/auth/register")
export class RegisterController {
  constructor(private readonly registration: RegistrationService) {}

  @Post("start")
  @ApiOperation({
    summary: "Start registration",
    description:
      "Category + initial fields + terms; uniqueness §3 (duplicate → recovery paths); email OTP §4.1. Public endpoint.",
  })
  @ApiOkResponse({ type: StartRegistrationResponseDto })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  @ApiConflictResponse({ type: DuplicateIdentifierErrorDto })
  start(@Body() body: StartRegistrationDto) {
    return this.registration.start(body);
  }

  @Post("verify-email-otp")
  @ApiOperation({
    summary: "Verify registration email OTP",
    description: "Purpose-bound `registration_email_otp` only (§4.1 / §5.2).",
  })
  @ApiOkResponse({ type: VerifyRegistrationEmailOtpResponseDto })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  verifyEmailOtp(@Body() body: VerifyRegistrationEmailOtpDto) {
    return this.registration.verifyEmailOtp(body);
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
  async setPassword(
    @Headers(SECURE_PASSWORD_CHANNEL_HEADER) secureChannel: string | undefined,
    @Headers("x-hamsu-edge-auth") edgeAuth: string | undefined,
    @Body() body: SetRegistrationPasswordDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    assertSecurePasswordChannel(secureChannel, edgeAuth);
    const result = await this.registration.setPassword(body);
    writeSessionCookies(res, result.sessionId, result.absoluteExpiresAt);
    return {
      sessionEstablished: result.sessionEstablished,
      userAccountId: result.userAccountId,
      sessionId: result.sessionId,
      tokens: null,
    };
  }
}
