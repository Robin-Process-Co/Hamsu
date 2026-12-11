import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
} from "@nestjs/common";

/** 429 with stable client error code (Nest 10 typings omit TooManyRequestsException here). */
function tooManyRequests(body: { code: string; message: string }): HttpException {
  return new HttpException(body, HttpStatus.TOO_MANY_REQUESTS);
}
import { v4 as uuidv4 } from "uuid";
import type { PoolClient } from "pg";
import { query, withTransaction } from "../db";
import { generateOtpCode, hashOtp } from "../crypto";
import { sendOtpEmail } from "../mail";
import {
  applyFailedAttempt,
  challengeExpiresAt,
  evaluateSendLimits,
  isChallengeExpired,
  isRestricted,
} from "./otp-policy";

export type ChallengeRow = {
  challenge_id: string;
  purpose: string;
  user_account_id: string | null;
  registration_request_id: string | null;
  destination_hint: string | null;
  code_hash: string;
  expires_at: Date;
  consumed_at: Date | null;
  attempt_count: number;
  send_count: number;
  status: string;
  restricted_until: Date | null;
  created_at: Date;
};

type IssueScope = {
  purpose: string;
  userAccountId?: string | null;
  registrationRequestId?: string | null;
  destinationHint: string;
};

/**
 * Purpose-bound OTP challenge lifecycle (§5.2 / data-models.md §2.1F).
 * Never logs OTP plaintext.
 */
@Injectable()
export class OtpChallengeService {
  /**
   * Creates an open challenge after throttle + restriction checks; emails the code.
   * Returns challenge id only (never the code).
   */
  async issueNewChallenge(
    scope: IssueScope,
    mailPurposeLabel: string,
  ): Promise<{ challengeId: string }> {
    await this.assertMayIssue(scope);
    const code = generateOtpCode();
    const challengeId = uuidv4();
    const now = new Date();
    const expires = challengeExpiresAt(now);

    await query(
      `INSERT INTO auth_challenge (
        challenge_id, purpose, user_account_id, registration_request_id, destination_hint,
        code_hash, expires_at, created_at, status, attempt_count, send_count, restricted_until
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'open',0,1,NULL)`,
      [
        challengeId,
        scope.purpose,
        scope.userAccountId ?? null,
        scope.registrationRequestId ?? null,
        scope.destinationHint,
        hashOtp(code),
        expires.toISOString(),
        now.toISOString(),
      ],
    );

    await sendOtpEmail(scope.destinationHint, mailPurposeLabel, code);
    return { challengeId };
  }

  /**
   * Issues a challenge inside an existing transaction (e.g. registration start).
   * Caller must have already passed assertMayIssue when appropriate.
   */
  async insertChallengeInTransaction(
    client: PoolClient,
    scope: IssueScope,
    mailPurposeLabel: string,
  ): Promise<{ challengeId: string }> {
    await this.assertMayIssue(scope);
    const code = generateOtpCode();
    const challengeId = uuidv4();
    const now = new Date();
    const expires = challengeExpiresAt(now);

    await client.query(
      `INSERT INTO auth_challenge (
        challenge_id, purpose, user_account_id, registration_request_id, destination_hint,
        code_hash, expires_at, created_at, status, attempt_count, send_count, restricted_until
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'open',0,1,NULL)`,
      [
        challengeId,
        scope.purpose,
        scope.userAccountId ?? null,
        scope.registrationRequestId ?? null,
        scope.destinationHint,
        hashOtp(code),
        expires.toISOString(),
        now.toISOString(),
      ],
    );

    await sendOtpEmail(scope.destinationHint, mailPurposeLabel, code);
    return { challengeId };
  }

  /**
   * Verifies a challenge code. On failure increments attempts; may close + restrict.
   * On success marks consumed. Does not return or log the code.
   */
  async verifyOpenChallenge(input: {
    challenge: ChallengeRow;
    expectedPurpose: string;
    code: string;
  }): Promise<void> {
    const { challenge, expectedPurpose, code } = input;
    if (challenge.purpose !== expectedPurpose) {
      throw new BadRequestException({
        code: "VALIDATION",
        message: "Challenge purpose mismatch",
      });
    }
    if (challenge.status !== "open" || challenge.consumed_at) {
      throw new BadRequestException({
        code: "VALIDATION",
        message: "Challenge invalid",
      });
    }
    if (isRestricted(challenge.restricted_until)) {
      throw tooManyRequests({
        code: "CHALLENGE_RESTRICTED",
        message: "Verification temporarily restricted. Try again later.",
      });
    }
    if (isChallengeExpired(new Date(challenge.expires_at))) {
      await query(
        `UPDATE auth_challenge SET status = 'expired' WHERE challenge_id = $1 AND status = 'open'`,
        [challenge.challenge_id],
      );
      throw new BadRequestException({
        code: "VALIDATION",
        message: "Challenge expired",
      });
    }

    if (challenge.code_hash !== hashOtp(code)) {
      const outcome = applyFailedAttempt(challenge.attempt_count);
      if (outcome.status === "closed_max_attempts") {
        await query(
          `UPDATE auth_challenge
           SET attempt_count = $1, status = $2, restricted_until = $3
           WHERE challenge_id = $4`,
          [
            outcome.nextAttemptCount,
            outcome.status,
            outcome.restrictedUntil!.toISOString(),
            challenge.challenge_id,
          ],
        );
        // Purpose-level restriction: stamp open siblings for same purpose/id.
        await this.stampPurposeRestriction(challenge, outcome.restrictedUntil!);
        throw tooManyRequests({
          code: "CHALLENGE_RESTRICTED",
          message: "Too many failed attempts. Try again after the restriction period.",
        });
      }
      await query(
        `UPDATE auth_challenge SET attempt_count = $1 WHERE challenge_id = $2`,
        [outcome.nextAttemptCount, challenge.challenge_id],
      );
      throw new BadRequestException({
        code: "VALIDATION",
        message: "Invalid code",
      });
    }

    await query(
      `UPDATE auth_challenge
       SET consumed_at = NOW(), status = 'consumed'
       WHERE challenge_id = $1 AND status = 'open'`,
      [challenge.challenge_id],
    );
  }

  /**
   * Replacement send for the same purpose (§5.2).
   * Invalidates prior open challenge; preserves attempt_count and restricted_until.
   */
  async resend(challengeId: string, mailPurposeLabel?: string): Promise<{ challengeId: string }> {
    const { rows } = await query<ChallengeRow>(
      `SELECT * FROM auth_challenge WHERE challenge_id = $1`,
      [challengeId],
    );
    const prior = rows[0];
    if (!prior || !prior.destination_hint) {
      throw new BadRequestException({ code: "VALIDATION", message: "Challenge invalid" });
    }
    if (prior.status === "closed_max_attempts" || isRestricted(prior.restricted_until)) {
      throw tooManyRequests({
        code: "CHALLENGE_RESTRICTED",
        message: "Verification temporarily restricted. Try again later.",
      });
    }
    if (prior.status !== "open" || prior.consumed_at) {
      throw new BadRequestException({ code: "VALIDATION", message: "Challenge invalid" });
    }

    const scope: IssueScope = {
      purpose: prior.purpose,
      userAccountId: prior.user_account_id,
      registrationRequestId: prior.registration_request_id,
      destinationHint: prior.destination_hint,
    };
    await this.assertMayIssue(scope, { ignoreCooldownFromChallengeId: prior.challenge_id });

    // Cooldown measured from prior.created_at (last send for this open challenge).
    const cooldown = evaluateSendLimits({
      lastSentAt: new Date(prior.created_at),
      sendsLastHour: 0,
      sendsLastDay: 0,
    });
    if (!cooldown.allowed && cooldown.reason === "cooldown") {
      // Still enforce 60s against this challenge's last send even if hourly query differs.
      throw tooManyRequests({
        code: "RATE_LIMITED",
        message: "Please wait before requesting another code.",
      });
    }

    const code = generateOtpCode();
    const nextId = uuidv4();
    const now = new Date();
    const expires = challengeExpiresAt(now);
    const inheritedAttempts = prior.attempt_count;
    const inheritedRestriction = prior.restricted_until;

    await withTransaction(async (client) => {
      await client.query(
        `UPDATE auth_challenge
         SET status = 'superseded', consumed_at = COALESCE(consumed_at, NOW())
         WHERE challenge_id = $1`,
        [prior.challenge_id],
      );
      await client.query(
        `INSERT INTO auth_challenge (
          challenge_id, purpose, user_account_id, registration_request_id, destination_hint,
          code_hash, expires_at, created_at, status, attempt_count, send_count, restricted_until
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'open',$9,1,$10)`,
        [
          nextId,
          prior.purpose,
          prior.user_account_id,
          prior.registration_request_id,
          prior.destination_hint,
          hashOtp(code),
          expires.toISOString(),
          now.toISOString(),
          inheritedAttempts,
          inheritedRestriction ? new Date(inheritedRestriction).toISOString() : null,
        ],
      );
    });

    await sendOtpEmail(
      prior.destination_hint,
      mailPurposeLabel ?? prior.purpose,
      code,
    );
    return { challengeId: nextId };
  }

  async loadById(challengeId: string): Promise<ChallengeRow | null> {
    const { rows } = await query<ChallengeRow>(
      `SELECT * FROM auth_challenge WHERE challenge_id = $1`,
      [challengeId],
    );
    return rows[0] ?? null;
  }

  async loadLatestForRegistration(
    registrationRequestId: string,
    purpose: string,
  ): Promise<ChallengeRow | null> {
    const { rows } = await query<ChallengeRow>(
      `SELECT * FROM auth_challenge
       WHERE registration_request_id = $1 AND purpose = $2
       ORDER BY created_at DESC LIMIT 1`,
      [registrationRequestId, purpose],
    );
    return rows[0] ?? null;
  }

  private async assertMayIssue(
    scope: IssueScope,
    opts?: { ignoreCooldownFromChallengeId?: string },
  ): Promise<void> {
    const now = new Date();
    const restriction = await this.findActiveRestriction(scope);
    if (restriction && isRestricted(restriction, now)) {
      throw tooManyRequests({
        code: "CHALLENGE_RESTRICTED",
        message: "Verification temporarily restricted. Try again later.",
      });
    }

    const { lastSentAt, sendsLastHour, sendsLastDay } = await this.sendStats(scope);
    const decision = evaluateSendLimits({
      lastSentAt:
        opts?.ignoreCooldownFromChallengeId && lastSentAt
          ? // Hourly/daily still apply; cooldown checked separately in resend against prior row.
            null
          : lastSentAt,
      sendsLastHour,
      sendsLastDay,
      now,
    });
    if (!decision.allowed) {
      throw tooManyRequests({
        code: "RATE_LIMITED",
        message:
          decision.reason === "cooldown"
            ? "Please wait before requesting another code."
            : "Too many verification codes requested. Try again later.",
      });
    }
  }

  private async findActiveRestriction(scope: IssueScope): Promise<Date | null> {
    const { rows } = await query<{ restricted_until: Date }>(
      `SELECT restricted_until FROM auth_challenge
       WHERE purpose = $1
         AND restricted_until IS NOT NULL
         AND restricted_until > NOW()
         AND (
           ($2::uuid IS NOT NULL AND user_account_id = $2)
           OR ($3::uuid IS NOT NULL AND registration_request_id = $3)
           OR (destination_hint = $4)
         )
       ORDER BY restricted_until DESC
       LIMIT 1`,
      [
        scope.purpose,
        scope.userAccountId ?? null,
        scope.registrationRequestId ?? null,
        scope.destinationHint,
      ],
    );
    return rows[0]?.restricted_until ?? null;
  }

  private async sendStats(scope: IssueScope): Promise<{
    lastSentAt: Date | null;
    sendsLastHour: number;
    sendsLastDay: number;
  }> {
    const { rows } = await query<{
      last_sent: Date | null;
      sends_hour: string;
      sends_day: string;
    }>(
      `SELECT
         MAX(created_at) AS last_sent,
         COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '1 hour')::text AS sends_hour,
         COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '24 hours')::text AS sends_day
       FROM auth_challenge
       WHERE purpose = $1
         AND (
           ($2::uuid IS NOT NULL AND user_account_id = $2)
           OR ($3::uuid IS NOT NULL AND registration_request_id = $3)
           OR (destination_hint = $4)
         )`,
      [
        scope.purpose,
        scope.userAccountId ?? null,
        scope.registrationRequestId ?? null,
        scope.destinationHint,
      ],
    );
    const row = rows[0];
    return {
      lastSentAt: row?.last_sent ? new Date(row.last_sent) : null,
      sendsLastHour: Number(row?.sends_hour ?? 0),
      sendsLastDay: Number(row?.sends_day ?? 0),
    };
  }

  private async stampPurposeRestriction(
    challenge: ChallengeRow,
    restrictedUntil: Date,
  ): Promise<void> {
    await query(
      `UPDATE auth_challenge
       SET restricted_until = GREATEST(COALESCE(restricted_until, $1::timestamptz), $1::timestamptz)
       WHERE purpose = $2
         AND (
           ($3::uuid IS NOT NULL AND user_account_id = $3)
           OR ($4::uuid IS NOT NULL AND registration_request_id = $4)
           OR (destination_hint = $5)
         )
         AND status IN ('open', 'closed_max_attempts', 'expired', 'superseded')`,
      [
        restrictedUntil.toISOString(),
        challenge.purpose,
        challenge.user_account_id,
        challenge.registration_request_id,
        challenge.destination_hint,
      ],
    );
  }
}
