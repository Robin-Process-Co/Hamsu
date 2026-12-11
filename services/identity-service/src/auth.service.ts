import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { v4 as uuidv4 } from "uuid";
import { query, withTransaction } from "./db";
import { generateOtpCode, hashOtp, verifyPassword } from "./crypto";
import { sendOtpEmail } from "./mail";
import { KeycloakService } from "./keycloak.service";
import { SessionService } from "./session.service";

/** Ordinary sign-in email OTP purpose (§5.1–§5.2). */
export const PURPOSE_SIGN_IN = "sign_in";

@Injectable()
export class AuthService {
  constructor(
    private readonly keycloak: KeycloakService,
    private readonly sessions: SessionService,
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
      // SMS/TOTP activation paths exist in Docs but providers/enrollment may be incomplete — fail closed for non-email until wired.
      throw new BadRequestException({
        code: "VALIDATION",
        message: "Active authentication method is not available",
      });
    }

    const challengeId = uuidv4();
    const code = generateOtpCode();
    const now = new Date();
    const expires = new Date(now.getTime() + 10 * 60 * 1000);
    await query(
      `INSERT INTO auth_challenge (
        challenge_id, purpose, user_account_id, destination_hint, code_hash, expires_at, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        challengeId,
        PURPOSE_SIGN_IN,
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

  /**
   * Completes sign-in OTP and issues Keycloak tokens (D-126 lifetimes via realm).
   */
  async loginComplete(input: { challengeId: string; code: string }) {
    const { rows } = await query<{
      challenge_id: string;
      user_account_id: string;
      code_hash: string;
      expires_at: Date;
      consumed_at: Date | null;
      purpose: string;
      destination_hint: string | null;
    }>(
      `SELECT challenge_id, user_account_id, code_hash, expires_at, consumed_at, purpose, destination_hint
       FROM auth_challenge WHERE challenge_id = $1 AND purpose = $2`,
      [input.challengeId, PURPOSE_SIGN_IN],
    );
    const challenge = rows[0];
    if (!challenge || challenge.consumed_at || !challenge.user_account_id) {
      throw new BadRequestException({ code: "VALIDATION", message: "Challenge invalid" });
    }
    if (challenge.purpose !== PURPOSE_SIGN_IN) {
      throw new BadRequestException({ code: "VALIDATION", message: "Challenge purpose mismatch" });
    }
    if (new Date(challenge.expires_at).getTime() < Date.now()) {
      throw new BadRequestException({ code: "VALIDATION", message: "Challenge expired" });
    }
    if (challenge.code_hash !== hashOtp(input.code)) {
      throw new BadRequestException({ code: "VALIDATION", message: "Invalid code" });
    }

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

    await query(`UPDATE auth_challenge SET consumed_at = NOW() WHERE challenge_id = $1`, [
      challenge.challenge_id,
    ]);

    let tokens = null;
    let sessionId: string | null = null;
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
      tokens = {
        accessToken: bundle.accessToken,
        refreshToken: bundle.refreshToken,
        expiresIn: bundle.expiresIn,
        refreshExpiresIn: bundle.refreshExpiresIn,
        tokenType: bundle.tokenType,
      };
    } else if (this.keycloak.isConfigured() && !account.keycloak_subject) {
      // Legacy local-only account: cannot mint IdP tokens without subject — fail closed for token path.
      const session = await this.sessions.createSession(challenge.user_account_id, null);
      sessionId = session.sessionId;
    } else {
      const session = await this.sessions.createSession(challenge.user_account_id, null);
      sessionId = session.sessionId;
    }

    return {
      sessionEstablished: true as const,
      userAccountId: challenge.user_account_id,
      sessionId,
      tokens,
    };
  }

  /** Resends a challenge code for the same purpose (§5.2). */
  async resendChallenge(challengeId: string) {
    const { rows } = await query<{
      challenge_id: string;
      purpose: string;
      destination_hint: string | null;
      consumed_at: Date | null;
      user_account_id: string | null;
      registration_request_id: string | null;
    }>(`SELECT * FROM auth_challenge WHERE challenge_id = $1`, [challengeId]);
    const prior = rows[0];
    if (!prior || prior.consumed_at || !prior.destination_hint) {
      throw new BadRequestException({ code: "VALIDATION", message: "Challenge invalid" });
    }
    const code = generateOtpCode();
    const nextId = uuidv4();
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
          nextId,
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
    return { accepted: true as const, challengeId: nextId };
  }
}
