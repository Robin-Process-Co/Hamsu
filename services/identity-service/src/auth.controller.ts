import { Body, Controller, Get, Headers, Post, UnauthorizedException } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { AuthService } from "./auth.service";
import { RecoveryService } from "./recovery.service";
import { SessionService } from "./session.service";
import { query } from "./db";
import {
  AcceptedResponseDto,
  ChallengeResendDto,
  ChallengeResendResponseDto,
  IdentityErrorBodyDto,
  LoginCompleteDto,
  LoginStartDto,
  LoginStartResponseDto,
  PasswordRecoveryDto,
  PasswordResetCompleteDto,
  UsernameRecoveryDto,
} from "./dto/auth.dto";
import { AuthenticatedSessionResponseDto } from "./dto/session-tokens.dto";
import { ApiProperty } from "@nestjs/swagger";

class PasswordResetCompleteResponseDto {
  @ApiProperty()
  passwordUpdated!: true;
}

class SessionMeResponseDto {
  @ApiProperty({ format: "uuid" })
  userAccountId!: string;

  @ApiProperty()
  email!: string;

  @ApiProperty()
  registrationLifecycle!: string;

  @ApiProperty({ description: "Participation remains blocked until verification completes" })
  limitedDashboard!: true;

  @ApiProperty({
    description: "KYC/KYB/authority/eligibility are not implied by registration",
  })
  verificationRequired!: true;
}

@ApiTags("auth")
@Controller("api/v1/auth")
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly recovery: RecoveryService,
    private readonly sessions: SessionService,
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
  loginStart(@Body() body: LoginStartDto) {
    return this.auth.loginStart(body);
  }

  @Post("login/complete")
  @ApiOperation({
    summary: "Complete sign-in challenge",
    description:
      "Consumes purpose-bound sign_in OTP; creates auth_session; issues Keycloak tokens when configured (D-126: 15m access, rotating refresh ≤12h, idle 30m on realm).",
  })
  @ApiOkResponse({ type: AuthenticatedSessionResponseDto })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  loginComplete(@Body() body: LoginCompleteDto) {
    return this.auth.loginComplete(body);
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
    summary: "Current limited-dashboard session context",
    description:
      "Requires X-Session-Id from product auth_session. Does not imply KYC/KYB/eligibility.",
  })
  @ApiHeader({ name: "x-session-id", required: true })
  @ApiOkResponse({ type: SessionMeResponseDto })
  @ApiUnauthorizedResponse({ type: IdentityErrorBodyDto })
  async sessionMe(@Headers("x-session-id") sessionId?: string) {
    if (!sessionId) {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Session required" });
    }
    const session = await this.sessions.loadActiveSession(sessionId);
    if (!session) {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Session invalid" });
    }
    const { rows } = await query<{
      email: string;
      registration_lifecycle: string;
    }>(
      `SELECT email, registration_lifecycle FROM user_account WHERE user_account_id = $1`,
      [session.userAccountId],
    );
    const account = rows[0];
    if (!account) {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Session invalid" });
    }
    return {
      userAccountId: session.userAccountId,
      email: account.email,
      registrationLifecycle: account.registration_lifecycle,
      limitedDashboard: true as const,
      verificationRequired: true as const,
    };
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
  passwordResetComplete(@Body() body: PasswordResetCompleteDto) {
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
