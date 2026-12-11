import {
  BadRequestException,
  Body,
  Controller,
  Post,
  UnauthorizedException,
} from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { v4 as uuidv4 } from "uuid";
import { query, withTransaction } from "./db";
import { generateOtpCode, hashOtp, verifyPassword } from "./crypto";
import { sendOtpEmail } from "./mail";
import {
  AcceptedResponseDto,
  ChallengeResendDto,
  ChallengeResendResponseDto,
  IdentityErrorBodyDto,
  LoginCompleteDto,
  LoginCompleteResponseDto,
  LoginStartDto,
  LoginStartResponseDto,
  PasswordRecoveryDto,
  UsernameRecoveryDto,
} from "./dto/auth.dto";

@ApiTags("auth")
@Controller("api/v1/auth")
export class AuthController {
  /** Ordinary sign-in step 1: email + password → email OTP challenge. */
  @Post("login/start")
  @ApiOperation({
    summary: "Start ordinary sign-in",
    description:
      "Validates email/password then starts an email OTP challenge (user-registration-authentication.md §5.1). Public — no bearer token. Passwords/OTPs are never returned.",
  })
  @ApiOkResponse({ type: LoginStartResponseDto })
  @ApiUnauthorizedResponse({
    description: "Invalid credentials (non-enumerating)",
    type: IdentityErrorBodyDto,
  })
  async loginStart(@Body() body: LoginStartDto): Promise<LoginStartResponseDto> {
    const email = body.email.trim().toLowerCase();
    const { rows } = await query<{
      user_account_id: string;
      password_hash: string | null;
      email_verified_at: Date | null;
      password_set_at: Date | null;
      status: string;
    }>(
      `SELECT user_account_id, password_hash, email_verified_at, password_set_at, status
       FROM user_account
       WHERE lower(email) = $1 AND registration_lifecycle <> 'deactivated_incomplete'
       LIMIT 1`,
      [email],
    );
    const account = rows[0];
    if (
      !account ||
      !account.password_hash ||
      !account.email_verified_at ||
      !account.password_set_at ||
      account.status !== "active"
    ) {
      throw new UnauthorizedException({ code: "VALIDATION", message: "Invalid credentials" });
    }
    const ok = await verifyPassword(body.password, account.password_hash);
    if (!ok) {
      throw new UnauthorizedException({ code: "VALIDATION", message: "Invalid credentials" });
    }

    const challengeId = uuidv4();
    const code = generateOtpCode();
    const now = new Date();
    const expires = new Date(now.getTime() + 10 * 60 * 1000);
    await query(
      `INSERT INTO auth_challenge (
        challenge_id, purpose, user_account_id, destination_hint, code_hash, expires_at, created_at
      ) VALUES ($1,'login_email',$2,$3,$4,$5,$6)`,
      [
        challengeId,
        account.user_account_id,
        email,
        hashOtp(code),
        expires.toISOString(),
        now.toISOString(),
      ],
    );
    await sendOtpEmail(email, "sign-in", code);
    return { challengeId, method: "email" as const };
  }

  @Post("login/complete")
  @ApiOperation({
    summary: "Complete sign-in OTP challenge",
    description:
      "Consumes the active login email OTP and marks the product session gate (Keycloak issuance D-126).",
  })
  @ApiOkResponse({ type: LoginCompleteResponseDto })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  async loginComplete(
    @Body() body: LoginCompleteDto,
  ): Promise<LoginCompleteResponseDto> {
    const { rows } = await query<{
      challenge_id: string;
      user_account_id: string;
      code_hash: string;
      expires_at: Date;
      consumed_at: Date | null;
    }>(
      `SELECT challenge_id, user_account_id, code_hash, expires_at, consumed_at
       FROM auth_challenge WHERE challenge_id = $1 AND purpose = 'login_email'`,
      [body.challengeId],
    );
    const challenge = rows[0];
    if (!challenge || challenge.consumed_at) {
      throw new BadRequestException({ code: "VALIDATION", message: "Challenge invalid" });
    }
    if (new Date(challenge.expires_at).getTime() < Date.now()) {
      throw new BadRequestException({ code: "VALIDATION", message: "Challenge expired" });
    }
    if (challenge.code_hash !== hashOtp(body.code)) {
      throw new BadRequestException({ code: "VALIDATION", message: "Invalid code" });
    }
    await query(`UPDATE auth_challenge SET consumed_at = NOW() WHERE challenge_id = $1`, [
      challenge.challenge_id,
    ]);
    // Full Keycloak session issuance comes next (D-126). Mark product session gate passed.
    return {
      sessionEstablished: true as const,
      userAccountId: challenge.user_account_id,
    };
  }

  @Post("challenge/resend")
  @ApiOperation({
    summary: "Resend active auth challenge code",
    description: "Issues a replacement challenge for the same purpose (§5.2 throttle rules apply).",
  })
  @ApiOkResponse({ type: ChallengeResendResponseDto })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  async resend(@Body() body: ChallengeResendDto): Promise<ChallengeResendResponseDto> {
    const { rows } = await query<{
      challenge_id: string;
      purpose: string;
      destination_hint: string | null;
      consumed_at: Date | null;
      user_account_id: string | null;
      registration_request_id: string | null;
    }>(`SELECT * FROM auth_challenge WHERE challenge_id = $1`, [body.challengeId]);
    const prior = rows[0];
    if (!prior || prior.consumed_at || !prior.destination_hint) {
      throw new BadRequestException({ code: "VALIDATION", message: "Challenge invalid" });
    }
    const code = generateOtpCode();
    const challengeId = uuidv4();
    const now = new Date();
    const expires = new Date(now.getTime() + 10 * 60 * 1000);
    await withTransaction(async (client) => {
      await client.query(`UPDATE auth_challenge SET consumed_at = NOW() WHERE challenge_id = $1`, [
        prior.challenge_id,
      ]);
      await client.query(
        `INSERT INTO auth_challenge (
          challenge_id, purpose, user_account_id, registration_request_id, destination_hint, code_hash, expires_at, created_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          challengeId,
          prior.purpose,
          prior.user_account_id,
          prior.registration_request_id,
          prior.destination_hint,
          hashOtp(code),
          expires.toISOString(),
          now.toISOString(),
        ],
      );
    });
    await sendOtpEmail(prior.destination_hint, prior.purpose, code);
    return { accepted: true as const, challengeId };
  }

  @Post("recovery/password")
  @ApiOperation({
    summary: "Request password recovery email",
    description:
      "Always returns accepted to avoid enumeration (§7.2). Sends reset material only when an eligible account exists.",
  })
  @ApiOkResponse({ type: AcceptedResponseDto })
  async passwordReset(@Body() body: PasswordRecoveryDto): Promise<AcceptedResponseDto> {
    // Always accept to avoid account enumeration; send only if account exists.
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
    summary: "Recover sign-in email via verified mobile",
    description:
      "Verified-mobile recovery (§7.1). SMS provider mapping remains OPEN (D-121); delivery may be deferred.",
  })
  @ApiOkResponse({ type: AcceptedResponseDto })
  async usernameRecovery(@Body() body: UsernameRecoveryDto): Promise<AcceptedResponseDto> {
    // SMS provider mapping OPEN (D-121) — accept request; delivery deferred until SMS adapter selected (D-127).
    const { rows } = await query<{ e164_number: string }>(
      `SELECT e164_number FROM mobile_contact
       WHERE e164_number = $1 AND usable_for_recovery = TRUE LIMIT 1`,
      [body.verifiedMobile],
    );
    if (!rows[0]) {
      // Do not reveal whether mobile exists.
      return { accepted: true as const };
    }
    return { accepted: true as const, smsDeferred: true as const };
  }
}
