import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { query } from "./db";
import { verifyPassword } from "./crypto";
import { KeycloakService } from "./keycloak.service";
import { SessionService } from "./session.service";
import { OtpChallengeService } from "./otp/otp-challenge.service";

/** Ordinary sign-in email OTP purpose (§5.1–§5.2). */
export const PURPOSE_SIGN_IN = "sign_in";

@Injectable()
export class AuthService {
  constructor(
    private readonly keycloak: KeycloakService,
    private readonly sessions: SessionService,
    private readonly otp: OtpChallengeService,
  ) {}

  /**
   * Validates email/password then starts active-method challenge (§5.1).
   * Does not create a session until loginComplete succeeds.
   */
  async loginStart(input: { email: string; password: string }) {
    const email = input.email.trim().toLowerCase();
    const { rows } = await query<{
      user_account_id: string;
      password_hash: string | null;
      email_verified_at: Date | null;
      password_set_at: Date | null;
      status: string;
      keycloak_subject: string | null;
    }>(
      `SELECT user_account_id, password_hash, email_verified_at, password_set_at, status, keycloak_subject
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
      throw new UnauthorizedException({
        code: "INVALID_CREDENTIALS",
        message: "Invalid credentials",
      });
    }
    const ok = await verifyPassword(input.password, account.password_hash);
    if (!ok) {
      throw new UnauthorizedException({
        code: "INVALID_CREDENTIALS",
        message: "Invalid credentials",
      });
    }

    const { rows: methodRows } = await query<{ active_method: string }>(
      `SELECT active_method FROM auth_method_setting WHERE user_account_id = $1`,
      [account.user_account_id],
    );
    const method = (methodRows[0]?.active_method || "email") as "email" | "sms" | "totp";
    if (method !== "email") {
      throw new BadRequestException({
        code: "VALIDATION",
        message: "Active authentication method is not available",
      });
    }

    const { challengeId } = await this.otp.issueNewChallenge(
      {
        purpose: PURPOSE_SIGN_IN,
        userAccountId: account.user_account_id,
        deliveryAddress: email,
      },
      "sign-in",
    );
    return { challengeId, method: "email" as const };
  }

  /**
   * Completes sign-in OTP and issues Keycloak tokens (D-126 lifetimes via realm).
   */
  async loginComplete(input: { challengeId: string; code: string }) {
    const challenge = await this.otp.loadById(input.challengeId);
    if (!challenge || !challenge.user_account_id) {
      throw new BadRequestException({ code: "VALIDATION", message: "Challenge invalid" });
    }
    await this.otp.verifyOpenChallenge({
      challengeId: challenge.challenge_id,
      expectedPurpose: PURPOSE_SIGN_IN,
      code: input.code,
    });

    const { rows: accounts } = await query<{
      email: string;
      keycloak_subject: string | null;
    }>(
      `SELECT email, keycloak_subject FROM user_account WHERE user_account_id = $1`,
      [challenge.user_account_id],
    );
    const account = accounts[0];
    if (!account) {
      throw new BadRequestException({ code: "VALIDATION", message: "Challenge invalid" });
    }

    let sessionId: string | null = null;
    let absoluteExpiresAt: Date | null = null;
    if (this.keycloak.isConfigured() && account.keycloak_subject) {
      const bundle = await this.keycloak.issueUserTokens({
        keycloakSubject: account.keycloak_subject,
        email: account.email,
      });
      const session = await this.sessions.createSession(
        challenge.user_account_id,
        account.keycloak_subject,
      );
      sessionId = session.sessionId;
      absoluteExpiresAt = session.absoluteExpiresAt;
      try {
        await this.sessions.storeTokens(session.sessionId, {
          accessToken: bundle.accessToken,
          refreshToken: bundle.refreshToken,
          expiresIn: bundle.expiresIn,
        });
      } catch (err) {
        if (!(err instanceof Error) || !err.message.includes("token key")) throw err;
      }
    } else {
      const session = await this.sessions.createSession(challenge.user_account_id, null);
      sessionId = session.sessionId;
      absoluteExpiresAt = session.absoluteExpiresAt;
    }

    return {
      sessionEstablished: true as const,
      userAccountId: challenge.user_account_id,
      sessionId,
      absoluteExpiresAt,
      tokens: null,
    };
  }

  /** Resends a challenge code for the same purpose (§5.2). */
  async resendChallenge(challengeId: string) {
    const result = await this.otp.resend(challengeId);
    return { accepted: true as const, challengeId: result.challengeId };
  }
}
