import { BadRequestException, Injectable } from "@nestjs/common";
import { v4 as uuidv4 } from "uuid";
import { query, withTransaction } from "./db";
import { generateResetToken, hashPassword, hashToken } from "./crypto";
import { sendPasswordResetLinkEmail } from "./mail";
import { SessionService } from "./session.service";
import { KeycloakService } from "./keycloak.service";
import { isValidPasswordPolicy } from "./validation/iran";
import {
  OTP_MAX_SENDS_PER_DAY,
  OTP_MAX_SENDS_PER_HOUR,
  OTP_RESEND_MIN_INTERVAL_MS,
  evaluateSendLimits,
} from "./otp/otp-policy";

/** §7.2 password-reset link purpose (token hashed in code_hash). */
export const PURPOSE_PASSWORD_RESET_LINK = "password_reset_link";

const RESET_TTL_MS = 15 * 60 * 1000;

/**
 * Username / password recovery (§7.1–§7.2).
 * Destination/network throttle parameters remain OPEN (requirement still in force).
 */
@Injectable()
export class RecoveryService {
  constructor(
    private readonly sessions: SessionService,
    private readonly keycloak?: KeycloakService,
  ) {}

  /**
   * Always returns accepted (enumeration-safe). Issues §7.2 single-use email link when account exists.
   */
  async requestPasswordReset(emailRaw: string): Promise<{ accepted: true }> {
    const email = emailRaw.trim().toLowerCase();
    const { rows } = await query<{ user_account_id: string }>(
      `SELECT user_account_id FROM user_account
       WHERE lower(email) = $1 AND email_verified_at IS NOT NULL
         AND registration_lifecycle <> 'deactivated_incomplete' LIMIT 1`,
      [email],
    );
    if (!rows[0]) {
      return { accepted: true as const };
    }

    const userAccountId = rows[0].user_account_id;
    const now = new Date();

    const { rows: stats } = await query<{
      last_sent: Date | null;
      sends_hour: string;
      sends_day: string;
    }>(
      `SELECT
         MAX(created_at) AS last_sent,
         COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '1 hour')::text AS sends_hour,
         COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '24 hours')::text AS sends_day
       FROM auth_challenge
       WHERE purpose = $1 AND user_account_id = $2`,
      [PURPOSE_PASSWORD_RESET_LINK, userAccountId],
    );
    const decision = evaluateSendLimits({
      lastSentAt: stats[0]?.last_sent ? new Date(stats[0].last_sent) : null,
      sendsLastHour: Number(stats[0]?.sends_hour ?? 0),
      sendsLastDay: Number(stats[0]?.sends_day ?? 0),
      now,
    });
    // Enumeration-safe: do not reveal rate-limit via distinct error when no account;
    // when account exists, still enforce §5.2 intervals silently by skipping send.
    if (!decision.allowed) {
      return { accepted: true as const };
    }

    const token = generateResetToken();
    const challengeId = uuidv4();
    await withTransaction(async (client) => {
      await client.query(
        `UPDATE auth_challenge SET status = 'superseded'
         WHERE user_account_id = $1 AND purpose = $2 AND status = 'open'`,
        [userAccountId, PURPOSE_PASSWORD_RESET_LINK],
      );
      await client.query(
        `INSERT INTO auth_challenge (
          challenge_id, purpose, user_account_id, registration_request_id, destination_hint,
          code_hash, expires_at, created_at, status, attempt_count, send_count, restricted_until
        ) VALUES ($1,$2,$3,NULL,NULL,$4,$5,$6,'open',0,1,NULL)`,
        [
          challengeId,
          PURPOSE_PASSWORD_RESET_LINK,
          userAccountId,
          hashToken(token),
          new Date(now.getTime() + RESET_TTL_MS).toISOString(),
          now.toISOString(),
        ],
      );
    });

    const appBase = (process.env.PUBLIC_APP_URL || "http://localhost:3000").replace(
      /\/$/,
      "",
    );
    const resetPath = `${appBase}/auth/recover/password/complete?token=${encodeURIComponent(token)}`;
    await sendPasswordResetLinkEmail(email, resetPath);
    return { accepted: true as const };
  }

  /**
   * Completes §7.2 reset: verify token, set §4.2 password, revoke sessions, no auto sign-in.
   */
  async completePasswordReset(input: {
    token: string;
    password: string;
  }): Promise<{ passwordUpdated: true }> {
    if (!isValidPasswordPolicy(input.password)) {
      throw new BadRequestException({
        code: "VALIDATION",
        message: "Password does not meet complexity requirements",
      });
    }

    const tokenHash = hashToken(input.token);
    const outcome = await withTransaction(async (client) => {
      const locked = await client.query<{
        challenge_id: string;
        user_account_id: string;
        status: string;
        expires_at: Date;
      }>(
        `SELECT challenge_id, user_account_id, status, expires_at
         FROM auth_challenge
         WHERE purpose = $1 AND code_hash = $2
         FOR UPDATE`,
        [PURPOSE_PASSWORD_RESET_LINK, tokenHash],
      );
      const challenge = locked.rows[0];
      if (!challenge || !challenge.user_account_id) {
        return { ok: false as const };
      }
      if (challenge.status !== "open" || new Date(challenge.expires_at) <= new Date()) {
        if (challenge.status === "open") {
          await client.query(
            `UPDATE auth_challenge SET status = 'expired' WHERE challenge_id = $1 AND status = 'open'`,
            [challenge.challenge_id],
          );
        }
        return { ok: false as const };
      }

      const consumed = await client.query(
        `UPDATE auth_challenge
         SET consumed_at = NOW(), status = 'consumed'
         WHERE challenge_id = $1 AND status = 'open' AND consumed_at IS NULL
         RETURNING challenge_id`,
        [challenge.challenge_id],
      );
      if ((consumed.rowCount ?? 0) !== 1) {
        return { ok: false as const };
      }

      const account = await client.query<{
        status: string;
        deactivation_reason: string | null;
        keycloak_subject: string | null;
      }>(
        `SELECT status, deactivation_reason, keycloak_subject
         FROM user_account
         WHERE user_account_id = $1
           AND registration_lifecycle <> 'deactivated_incomplete'
         FOR UPDATE`,
        [challenge.user_account_id],
      );
      const row = account.rows[0];
      if (!row) return { ok: false as const };
      const passwordHash = await hashPassword(input.password);
      if (row.keycloak_subject) {
        if (!this.keycloak?.isConfigured()) return { ok: false as const };
        await this.keycloak.replaceLoginPassword(row.keycloak_subject, input.password);
      }
      const clearHold =
        row.status === "disabled" && row.deactivation_reason === "password_replacement_required";
      await client.query(
        `UPDATE user_account
         SET password_hash = $1,
             password_set_at = NOW(),
             updated_at = NOW(),
             status = CASE WHEN $3::boolean THEN 'active' ELSE status END,
             deactivation_reason = CASE WHEN $3::boolean THEN NULL ELSE deactivation_reason END
         WHERE user_account_id = $2`,
        [passwordHash, challenge.user_account_id, clearHold],
      );
      return { ok: true as const, userAccountId: challenge.user_account_id };
    });

    if (!outcome.ok) {
      throw new BadRequestException({
        code: "VALIDATION",
        message: "Reset link is invalid or expired",
      });
    }

    await this.sessions.revokeAllForUser(outcome.userAccountId);
    // Notification email of reset success is owned by notifications.md; omit body secrets.
    return { passwordUpdated: true as const };
  }

  /**
   * §7.1 username recovery. SMS mapping OPEN (D-121) — defer send; direct to support when ineligible.
   */
  async requestUsernameRecovery(verifiedMobile: string): Promise<{
    accepted: true;
    smsDeferred?: true;
    supportPath?: string;
  }> {
    const { rows } = await query<{ e164_number: string }>(
      `SELECT e164_number FROM mobile_contact
       WHERE e164_number = $1 AND usable_for_recovery = TRUE LIMIT 1`,
      [verifiedMobile],
    );
    if (!rows[0]) {
      return {
        accepted: true as const,
        supportPath: "/auth/support",
      };
    }
    // D-121: outbound SMS provider mapping OPEN — do not invent delivery.
    return { accepted: true as const, smsDeferred: true as const };
  }
}

/** Exported for tests — documents current §5.2 numeric constants still apply to reset links. */
export const PASSWORD_RESET_SEND_CAPS = {
  OTP_RESEND_MIN_INTERVAL_MS,
  OTP_MAX_SENDS_PER_HOUR,
  OTP_MAX_SENDS_PER_DAY,
};
