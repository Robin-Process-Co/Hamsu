import { Body, Controller, Get, Post, Query, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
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
      "§4.1–§4.2 password policy; provisions main Keycloak user; returns tokens when IdP configured (D-126). No second email OTP.",
  })
  @ApiOkResponse({ type: AuthenticatedSessionResponseDto })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  @ApiConflictResponse({ type: IdentityErrorBodyDto })
  setPassword(@Body() body: SetRegistrationPasswordDto, @Req() req: Request) {
    return setRegistrationPasswordFromHttp(this.registration, body, req);
  }
}
