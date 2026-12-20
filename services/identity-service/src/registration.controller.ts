import { Body, Controller, Get, Headers, Post, Query, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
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
import {
  readRegistrationContinuationFromHttp,
  setRegistrationPasswordFromHttp,
  verifyRegistrationFromHttp,
} from "./registration-http";
import { RegistrationService } from "./registration.service";

/**
 * Legacy aliases under `/api/v1/registration/*` — prefer `/api/v1/auth/register/*`.
 * Same handlers; kept for transitional Kong/PWA compatibility.
 */
@ApiTags("registration-legacy")
@Controller("api/v1/registration")
export class RegistrationController {
  constructor(private readonly registration: RegistrationService) {}

  @Post("start")
  @ApiOperation({ summary: "Start registration (legacy path)", deprecated: true })
  @ApiOkResponse({ type: StartRegistrationResponseDto })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  @ApiConflictResponse({ type: DuplicateIdentifierErrorDto })
  start(@Body() body: StartRegistrationDto) {
    return this.registration.start(body);
  }

  @Get("continuation")
  @ApiOperation({ summary: "Read registration continuation (legacy path)", deprecated: true })
  continuation(@Req() req: Request, @Query("request") request?: string) {
    return readRegistrationContinuationFromHttp(req, request);
  }

  @Post("verify-email-otp")
  @ApiOperation({ summary: "Verify registration email OTP (legacy path)", deprecated: true })
  @ApiOkResponse({ type: VerifyRegistrationEmailOtpResponseDto })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  verifyEmail(
    @Body() body: VerifyRegistrationEmailOtpDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return verifyRegistrationFromHttp(this.registration, body, req, res);
  }

  @Post("set-password")
  @ApiOperation({ summary: "Set registration password (legacy path)", deprecated: true })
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
