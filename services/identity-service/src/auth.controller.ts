import { Body, Controller, Post } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { query } from "./db";
import { generateOtpCode, hashOtp } from "./crypto";
import { sendOtpEmail } from "./mail";
import { v4 as uuidv4 } from "uuid";
import { AuthService } from "./auth.service";
import {
  AcceptedResponseDto,
  ChallengeResendDto,
  ChallengeResendResponseDto,
  IdentityErrorBodyDto,
  LoginCompleteDto,
  LoginStartDto,
  LoginStartResponseDto,
  PasswordRecoveryDto,
  UsernameRecoveryDto,
} from "./dto/auth.dto";
import { AuthenticatedSessionResponseDto } from "./dto/session-tokens.dto";

@ApiTags("auth")
@Controller("api/v1/auth")
export class AuthController {
  constructor(private readonly auth: AuthService) {}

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

  @Post("recovery/password")
  @ApiOperation({
    summary: "Request password recovery",
    description: "Always accepted to avoid enumeration (§7.2).",
  })
  @ApiOkResponse({ type: AcceptedResponseDto })
  async passwordReset(@Body() body: PasswordRecoveryDto): Promise<AcceptedResponseDto> {
    const email = body.email.trim().toLowerCase();
    const { rows } = await query<{ user_account_id: string }>(
      `SELECT user_account_id FROM user_account
       WHERE lower(email) = $1 AND email_verified_at IS NOT NULL
         AND registration_lifecycle <> 'deactivated_incomplete' LIMIT 1`,
      [email],
    );
    if (rows[0]) {
      const code = generateOtpCode();
      const challengeId = uuidv4();
      const now = new Date();
      await query(
        `INSERT INTO auth_challenge (
          challenge_id, purpose, user_account_id, destination_hint, code_hash, expires_at, created_at
        ) VALUES ($1,'password_reset',$2,$3,$4,$5,$6)`,
        [
          challengeId,
          rows[0].user_account_id,
          email,
          hashOtp(code),
          new Date(now.getTime() + 15 * 60 * 1000).toISOString(),
          now.toISOString(),
        ],
      );
      await sendOtpEmail(email, "password reset", code);
    }
    return { accepted: true as const };
  }

  @Post("recovery/username")
  @ApiOperation({
    summary: "Recover username via verified mobile",
    description: "§7.1; SMS delivery OPEN (D-121).",
  })
  @ApiOkResponse({ type: AcceptedResponseDto })
  async usernameRecovery(@Body() body: UsernameRecoveryDto): Promise<AcceptedResponseDto> {
    const { rows } = await query<{ e164_number: string }>(
      `SELECT e164_number FROM mobile_contact
       WHERE e164_number = $1 AND usable_for_recovery = TRUE LIMIT 1`,
      [body.verifiedMobile],
    );
    if (!rows[0]) {
      return { accepted: true as const };
    }
    return { accepted: true as const, smsDeferred: true as const };
  }
}
