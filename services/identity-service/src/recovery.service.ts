import { BadRequestException, Injectable, OnModuleDestroy, ServiceUnavailableException } from "@nestjs/common";
import { logError } from "@hamsu/shared";
import { v4 as uuidv4 } from "uuid";
import { query, withTransaction } from "./db";
import { generateResetToken, hashPassword, hashToken } from "./crypto";
import { mailConfigured, sendPasswordChangedEmail, sendPasswordResetLinkEmail } from "./mail";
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

export type RecoveryMail = {
  /** Without a mail server nobody gets a link, and everybody is told so. */
  ready: () => boolean;
  sendResetLink: (to: string, resetUrl: string) => Promise<{ delivered: boolean }>;
  sendChanged: (to: string) => Promise<{ delivered: boolean }>;
};

/** HTTPS public origin for reset links. Localhost and plain HTTP are rejected. */
export function recoveryPublicOrigin(env: NodeJS.ProcessEnv = process.env): string {
  const raw = (env.PUBLIC_APP_URL || "").trim();
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new ServiceUnavailableException({
      code: "AUTH_SERVICE_UNAVAILABLE",
      message: "Password recovery is unavailable",
    });
  }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol !== "https:" || host === "localhost" || host === "127.0.0.1") {
    throw new ServiceUnavailableException({
      code: "AUTH_SERVICE_UNAVAILABLE",
      message: "Password recovery is unavailable",
    });
  }
  return parsed.origin;
}

const defaultMail: RecoveryMail = {
  ready: mailConfigured,
  sendResetLink: async (to, resetUrl) => {
    const result = await sendPasswordResetLinkEmail(to, resetUrl);
    return { delivered: result.delivered };
  },
  sendChanged: sendPasswordChangedEmail,
};

/**
 * Username / password recovery (§7.1–§7.2).
 * Limited per account here and per network address at the edge (§5.2).
 */
@Injectable()
export class RecoveryService implements OnModuleDestroy {
  constructor(
    private readonly sessions: SessionService,
    private readonly keycloak?: KeycloakService,
  ) {}

  mail: RecoveryMail = defaultMail;

  private readonly sending = new Set<Promise<void>>();

  /** Ends when every link that was asked for so far is sent or given up. */
  async settled(): Promise<void> {
    while (this.sending.size > 0) await Promise.all(this.sending);
  }

  onModuleDestroy(): Promise<void> {
    return this.settled();
  }

  /**
   * The same answer at the same point for an address with an account and for one without (§7.2): the link is made and sent
   * after it. What keeps everybody from a link is answered 503 before anything is looked up.
   */
  async requestPasswordReset(emailRaw: string): Promise<{ accepted: true }> {
    const appBase = recoveryPublicOrigin();
    if (!this.mail.ready()) {
      throw new ServiceUnavailableException({ code: "AUTH_SERVICE_UNAVAILABLE", message: "Password recovery is unavailable" });
    }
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

    const work: Promise<void> = this.sendResetLink(rows[0].user_account_id, email, appBase)
      // No address and no text of the error, which may carry one.
      .catch((err: unknown) => logError("identity-service", "password_reset_link_failed", { reason: err instanceof Error ? err.name : "unknown" }))
      .finally(() => this.sending.delete(work));
    this.sending.add(work);
    return { accepted: true as const };
  }

  private async sendResetLink(userAccountId: string, email: string, appBase: string): Promise<void> {
    const token = generateResetToken();
    const challengeId = uuidv4();
    const stored = await withTransaction(async (client) => {
      // One at a time for an account, so that requests at the same moment are counted one after the other.
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`, [PURPOSE_PASSWORD_RESET_LINK, userAccountId]);
      const now = new Date();
      const { rows: stats } = await client.query<{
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
      if (!decision.allowed) return false;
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
      return true;
    });
    // Enumeration-safe: a limit that is reached shows in no answer; the send is left out.
    if (!stored) return;

    // Fragment so the token is not sent to the edge, Next.js, or access logs.
    const resetPath = `${appBase}/auth/recover/password/complete#token=${encodeURIComponent(token)}`;
    let delivered = false;
    try {
      delivered = (await this.mail.sendResetLink(email, resetPath)).delivered;
    } catch {
      delivered = false;
    }
    if (!delivered) {
      await query(
        `UPDATE auth_challenge SET status = 'superseded'
         WHERE challenge_id = $1 AND status = 'open'`,
        [challengeId],
      );
    }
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

      const account = await client.query<{
        status: string;
        deactivation_reason: string | null;
        keycloak_subject: string | null;
        email: string;
        email_verified_at: Date | null;
        registration_lifecycle: string;
      }>(
        `SELECT status, deactivation_reason, keycloak_subject, email, email_verified_at, registration_lifecycle
         FROM user_account
         WHERE user_account_id = $1
           AND registration_lifecycle <> 'deactivated_incomplete'
         FOR UPDATE`,
        [challenge.user_account_id],
      );
      const row = account.rows[0];
      if (!row || !row.email_verified_at) return { ok: false as const };
      const clearHold =
        row.status === "disabled" && row.deactivation_reason === "password_replacement_required";
      const keycloakReady = Boolean(row.keycloak_subject) && Boolean(this.keycloak?.isConfigured());
      if (clearHold && !keycloakReady) {
        throw new ServiceUnavailableException({
          code: "AUTH_SERVICE_UNAVAILABLE",
          message: "Password recovery is unavailable",
        });
      }
      if (row.keycloak_subject && !this.keycloak?.isConfigured()) {
        throw new ServiceUnavailableException({
          code: "AUTH_SERVICE_UNAVAILABLE",
          message: "Password recovery is unavailable",
        });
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

      const passwordHash = await hashPassword(input.password);
      if (row.keycloak_subject) {
        await this.keycloak!.replaceLoginPassword(row.keycloak_subject, input.password);
      }
      await client.query(
        `UPDATE user_account
         SET password_hash = $1,
             password_set_at = NOW(),
             updated_at = NOW(),
             status = CASE WHEN $3::boolean THEN 'active' ELSE status END,
             deactivation_reason = CASE WHEN $3::boolean THEN NULL ELSE deactivation_reason END
         WHERE user_account_id = $2`,
        [passwordHash, challenge.user_account_id, clearHold && keycloakReady],
      );
      await this.sessions.revokeAllForUser(challenge.user_account_id, "password_reset", client);
      return {
        ok: true as const,
        userAccountId: challenge.user_account_id,
        email: row.email,
      };
    });

    if (!outcome.ok) {
      throw new BadRequestException({
        code: "VALIDATION",
        message: "Reset link is invalid or expired",
      });
    }

    const notice = await this.mail.sendChanged(outcome.email);
    if (!notice.delivered) {
      throw new ServiceUnavailableException({
        code: "AUTH_SERVICE_UNAVAILABLE",
        message: "Password recovery is unavailable",
      });
    }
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
