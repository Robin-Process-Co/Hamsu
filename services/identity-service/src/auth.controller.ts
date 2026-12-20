import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Post,
  Res,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import type { Response } from "express";
import { AuthService } from "./auth.service";
import { RecoveryService } from "./recovery.service";
import { SessionService } from "./session.service";
import { VerificationStatusService } from "./verification-status.service";
import {
  AcceptedResponseDto,
  ChallengeResendDto,
  ChallengeResendResponseDto,
  IdentityErrorBodyDto,
  LoginCompleteDto,
  LoginStartResponseDto,
  PasswordRecoveryDto,
  PasswordResetCompleteDto,
  UsernameRecoveryDto,
} from "./dto/auth.dto";
import { AuthenticatedSessionResponseDto } from "./dto/session-tokens.dto";
import { ApiProperty } from "@nestjs/swagger";
import { readCookie, SESSION_COOKIE, writeSessionCookies } from "./oidc/cookies";
import {
  assertSecurePasswordChannel,
  SECURE_PASSWORD_CHANNEL_HEADER,
} from "./secure-password-channel";

class PasswordResetCompleteResponseDto {
  @ApiProperty()
  passwordUpdated!: true;
}

@ApiTags("auth")
@Controller("api/v1/auth")
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly recovery: RecoveryService,
    private readonly sessions: SessionService,
    private readonly verificationStatus: VerificationStatusService,
  ) {}

  @Post("login/start")
  @ApiOperation({
    summary: "Start ordinary sign-in",
    description:
      "Email + password validation then active-method OTP challenge (§5.1). Public. No session until login/complete.",
  })
  @ApiOkResponse({ type: LoginStartResponseDto })
  @ApiUnauthorizedResponse({ type: IdentityErrorBodyDto })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  @ApiHeader({
    name: "X-Hamsu-Registration-Secure",
    required: true,
    description:
      "Must be 1, set by the main-plane HTTPS edge. Public HTTP clears the header. Any other value is rejected before the password is checked.",
  })
  loginStart() {
    throw new BadRequestException({
      code: "LOGIN_FLOW_REQUIRED",
      message: "Ordinary sign-in uses the authorization code flow",
    });
  }

  @Post("login/complete")
  @ApiOperation({
    summary: "Complete sign-in challenge",
    description:
      "Migration path. Consumes a purpose-bound sign_in OTP, stores any issued tokens on the server, and sets the opaque session cookie. Ordinary sign-in uses the authorization code flow.",
  })
  @ApiOkResponse({ type: AuthenticatedSessionResponseDto })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  async loginComplete(@Body() body: LoginCompleteDto, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.loginComplete(body);
    writeSessionCookies(res, result.sessionId, result.absoluteExpiresAt);
    return {
      sessionEstablished: result.sessionEstablished,
      userAccountId: result.userAccountId,
      sessionId: result.sessionId,
      tokens: null,
    };
  }

  @Post("challenge/resend")
  @ApiOperation({
    summary: "Resend challenge code",
    description: "Replacement challenge for the same purpose (§5.2).",
  })
  @ApiOkResponse({ type: ChallengeResendResponseDto })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  resend(@Body() body: ChallengeResendDto) {
    return this.auth.resendChallenge(body.challengeId);
  }

  @Get("session/me")
  @ApiOperation({
    summary: "Current limited-dashboard session and verification handoff status",
    description:
      "Requires the opaque Main session cookie. A stale X-Session-Id does not override that cookie. Does not imply KYC/KYB/eligibility. Does not accept unverified Keycloak claims as session proof.",
  })
  @ApiHeader({ name: "x-session-id", required: false })
  @ApiUnauthorizedResponse({ type: IdentityErrorBodyDto })
  async sessionMe(
    @Headers("x-session-id") sessionId?: string,
    @Headers("cookie") cookie?: string,
  ) {
    const resolved = readCookie(cookie, SESSION_COOKIE) || sessionId?.trim() || "";
    if (!resolved) {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Session required" });
    }
    const session = await this.sessions.loadActiveSession(resolved);
    if (!session) {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Session invalid" });
    }
    const status = await this.verificationStatus.forUser(session.userAccountId);
    if (!status) {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Session invalid" });
    }
    return status;
  }

  @Post("verification/mobile-ownership/start")
  @ApiOperation({
    summary: "Start national-ID/mobile ownership match (Iranian KYC step 1)",
    description:
      "Post-registration only (§8). Does not invent Finnotech success when the provider is not configured/enabled.",
  })
  @ApiHeader({ name: "x-session-id", required: true })
  async startMobileOwnership(@Headers("x-session-id") sessionId?: string) {
    if (!sessionId) {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Session required" });
    }
    const session = await this.sessions.loadActiveSession(sessionId);
    if (!session) {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Session invalid" });
    }
    const status = await this.verificationStatus.forUser(session.userAccountId);
    if (!status || status.accountCategory !== "iranian_individual") {
      throw new ServiceUnavailableException({
        code: "OWNERSHIP_MATCH_UNAVAILABLE",
        message: "National-ID/mobile ownership match applies to Iranian individual accounts only",
      });
    }
    if (!status.mobile.recorded) {
      throw new ServiceUnavailableException({
        code: "MOBILE_NOT_RECORDED",
        message: "No recorded mobile on account for ownership matching",
      });
    }
    if (status.providerNotes.finnotechOwnershipMatch === "not_configured") {
      throw new ServiceUnavailableException({
        code: "PROVIDER_NOT_CONFIGURED",
        message:
          "Finnotech ownership-match credentials are not configured; match was not executed and status remains not_checked",
      });
    }
    throw new ServiceUnavailableException({
      code: "PROVIDER_ENABLEMENT_PENDING",
      message:
        "Finnotech ownership-match enablement remains pending; match was not executed and status remains not_checked",
    });
  }

  @Post("recovery/password")
  @ApiOperation({
    summary: "Request password recovery",
    description: "§7.2 single-use email link; always accepted to avoid enumeration.",
  })
  @ApiOkResponse({ type: AcceptedResponseDto })
  passwordReset(@Body() body: PasswordRecoveryDto): Promise<AcceptedResponseDto> {
    return this.recovery.requestPasswordReset(body.email);
  }

  @Post("recovery/password/complete")
  @ApiOperation({
    summary: "Complete password reset",
    description:
      "§7.2: consume single-use link token, set §4.2 password, revoke sessions; does not sign the user in.",
  })
  @ApiOkResponse({ type: PasswordResetCompleteResponseDto })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  @ApiHeader({
    name: "X-Hamsu-Registration-Secure",
    required: true,
    description: "Must be 1, set by the main-plane HTTPS edge.",
  })
  passwordResetComplete(
    @Headers(SECURE_PASSWORD_CHANNEL_HEADER) secureChannel: string | undefined,
    @Headers("x-hamsu-edge-auth") edgeAuth: string | undefined,
    @Body() body: PasswordResetCompleteDto,
  ) {
    assertSecurePasswordChannel(secureChannel, edgeAuth);
    return this.recovery.completePasswordReset(body);
  }

  @Post("recovery/username")
  @ApiOperation({
    summary: "Recover username via verified mobile",
    description: "§7.1; SMS delivery OPEN (D-121). Support path when no usable recovery mobile.",
  })
  @ApiOkResponse({ type: AcceptedResponseDto })
  usernameRecovery(@Body() body: UsernameRecoveryDto) {
    return this.recovery.requestUsernameRecovery(body.verifiedMobile);
  }
}
