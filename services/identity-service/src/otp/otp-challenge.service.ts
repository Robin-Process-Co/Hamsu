import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
} from "@nestjs/common";
import { v4 as uuidv4 } from "uuid";
import type { PoolClient } from "pg";
import { query, queryOn, withTransaction } from "../db";
import { generateOtpCode, hashOtp } from "../crypto";
import { sendOtpEmail } from "../mail";
import {
  recordRegistrationEmailDeliveryAttempt,
  sanitizeSmtpFailure,
} from "../registration-email-delivery";
import {
  OTP_ACCOUNT_MAX_SENDS_PER_DAY,
  OTP_ACCOUNT_MAX_SENDS_PER_HOUR,
  OTP_MAILBOX_MAX_SENDS_PER_DAY,
  OTP_MAILBOX_MAX_SENDS_PER_HOUR,
  OTP_MAX_FAILED_ATTEMPTS,
  OTP_MAX_SENDS_PER_DAY,
  OTP_MAX_SENDS_PER_HOUR,
  OTP_RESEND_MIN_INTERVAL_MS,
  OTP_RESTRICTION_MS,
  challengeExpiresAt,
  evaluateSendLimits,
  isChallengeExpired,
  isRestricted,
} from "./otp-policy";
import { requireTestRegistrationOpen } from "../legal/legal-text";
import { requireMayRegister } from "../registration-limit";
import { countedMailbox } from "../validation/mailbox";

/** `refused` and `unavailable`: nothing was sent. `unknown`: the code may still arrive. */
export type OtpSendOutcome = "accepted" | "refused" | "unavailable" | "unknown";

/**
 * Delivery other than e-mail (SMS possession, D-139). Receives the plaintext code once, with the
 * challenge id as a key that is new for every code; must not log the code.
 */
export type OtpSender = (code: string, challengeId: string) => Promise<OtpSendOutcome>;

/** The code that confirms the platform-fee undertaking; it confirms nothing else (D-198). */
export const UNDERTAKING_PURPOSE = "undertaking_acceptance";

/** The code with which a party confirms a competition result (D-291); its limits count per confirmation. */
export const RESULT_CONFIRMATION_PURPOSE = "result_confirmation";

/** Purposes delivered only through an explicit sender; email resend is refused. */
export const SENDER_ONLY_PURPOSES: ReadonlySet<string> = new Set(["sms_access", UNDERTAKING_PURPOSE, RESULT_CONFIRMATION_PURPOSE]);

export type IssuedOtp = {
  challengeId: string;
  /** True only when the configured SMTP transport accepted the message. */
  delivered: boolean;
  expiresAt: string;
  resendAvailableAt: string;
};

type StoredOtp = { challengeId: string; code: string; issuedAt: Date; expires: Date };

/** `recordDelivery` uses a connection of its own, so it runs only after the transaction has given its connection back. */
export type SentOtp = IssuedOtp & { recordDelivery: () => Promise<void> };

/** 429 with stable client error codes (Nest typings omit TooManyRequestsException here). */
function tooManyRequests(body: { code: string; message: string; resendAvailableAt?: string }): HttpException {
  return new HttpException(body, HttpStatus.TOO_MANY_REQUESTS);
}

export type ChallengeRow = {
  challenge_id: string;
  purpose: string;
  user_account_id: string | null;
  registration_request_id: string | null;
  subject_id: string | null;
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

/**
 * Issuance scope for §5.2.
 * `deliveryAddress` is the in-memory send destination only — never persisted as destination_hint
 * until an approved masking algorithm exists (data-models.md §2.1F).
 */
export type IssueScope = {
  purpose: string;
  userAccountId?: string | null;
  registrationRequestId?: string | null;
  /**
   * What the code belongs to, when the limits count for that and not for the account. A new code then
   * replaces the open one and keeps its count of wrong attempts.
   */
  subjectId?: string | null;
  /** Delivery address for this send; not stored raw in destination_hint. */
  deliveryAddress: string;
  /** A further limit of the caller, asked after the ones here and before the code is stored. It refuses by throwing. */
  alsoRequire?: (client: PoolClient) => Promise<void>;
};

/**
 * Purpose-bound OTP challenge lifecycle (§5.2 / data-models.md §2.1F).
 * Never logs OTP plaintext. Restriction and send limits key on purpose + subject, or without a subject on
 * purpose + account or registration_request (not destination_hint).
 */
@Injectable()
export class OtpChallengeService {
  /**
   * Creates an open challenge after throttle + restriction checks; emails the code after the commit, so
   * that no lock and no connection waits for the mail server.
   * Returns challenge id only (never the code).
   */
  async issueNewChallenge(
    scope: IssueScope,
    mailPurposeLabel: string,
  ): Promise<IssuedOtp> {
    const stored = await withTransaction(async (client) => {
      await this.lockIssueScope(client, scope);
      await this.assertMayIssue(client, scope);
      return this.storeOpenChallenge(client, scope);
    });
    const { recordDelivery, ...issued } = await this.sendStored(stored, scope, mailPurposeLabel);
    await recordDelivery();
    return issued;
  }

  /**
   * Issues a challenge whose code goes out through `sender`. The limits are checked and the challenge is
   * stored and committed first: a send may take long and must hold no transaction, and every attempt
   * counts towards the limits whatever becomes of it. A code that was not sent is closed, so that it
   * cannot be guessed. After an unknown outcome it stays valid, because the message may have arrived.
   */
  async issueThroughSender(
    scope: IssueScope,
    sender: OtpSender,
  ): Promise<Omit<IssuedOtp, "delivered"> & { outcome: OtpSendOutcome; failedAttempts: number }> {
    const stored = await withTransaction(async (client) => {
      await this.lockIssueScope(client, scope);
      await this.assertMayIssue(client, scope);
      await scope.alsoRequire?.(client);
      const failedAttempts = scope.subjectId ? await this.replaceOpenOfSubject(client, scope) : 0;
      const challenge = await this.storeOpenChallenge(client, scope, { attemptCount: failedAttempts, restrictedUntil: null });
      return { ...challenge, failedAttempts };
    });
    // A sender that fails without an outcome does not say that nothing was sent.
    const outcome = await sender(stored.code, stored.challengeId).catch((): OtpSendOutcome => "unknown");
    if (outcome === "refused" || outcome === "unavailable") {
      await query(`UPDATE auth_challenge SET status = 'expired' WHERE challenge_id = $1 AND status = 'open'`, [stored.challengeId]);
    }
    return {
      challengeId: stored.challengeId,
      outcome,
      failedAttempts: stored.failedAttempts,
      expiresAt: stored.expires.toISOString(),
      resendAvailableAt: new Date(stored.issuedAt.getTime() + OTP_RESEND_MIN_INTERVAL_MS).toISOString(),
    };
  }

  /**
   * Voids the open code of a subject. A code that is being issued or checked at this moment is waited for,
   * so afterwards none that was stored before can succeed. The transaction of the caller keeps it so
   * until it ends.
   */
  async closeSubject(client: PoolClient, purpose: string, subjectId: string): Promise<void> {
    await this.lockSubject(client, purpose, subjectId);
    await client.query(
      `UPDATE auth_challenge SET status = 'superseded' WHERE subject_id = $1 AND purpose = $2 AND status = 'open'`,
      [subjectId, purpose],
    );
  }

  /** Closes the open code of the subject. Returns the wrong attempts to carry on; a finished restriction starts anew. */
  private async replaceOpenOfSubject(client: PoolClient, scope: IssueScope): Promise<number> {
    await client.query(
      `UPDATE auth_challenge SET status = 'superseded' WHERE subject_id = $1 AND purpose = $2 AND status = 'open'`,
      [scope.subjectId, scope.purpose],
    );
    const { rows } = await client.query<{ status: string; attempt_count: number }>(
      `SELECT status, attempt_count FROM auth_challenge WHERE subject_id = $1 AND purpose = $2 ORDER BY created_at DESC LIMIT 1`,
      [scope.subjectId, scope.purpose],
    );
    return !rows[0] || rows[0].status === "closed_max_attempts" ? 0 : rows[0].attempt_count;
  }

  /**
   * Issues a challenge inside an existing transaction (e.g. registration start).
   * Acquires the same scope advisory lock so concurrent starts cannot bypass caps.
   * The caller runs `recordDelivery` after the transaction, also when it was rolled back.
   */
  async insertChallengeInTransaction(
    client: PoolClient,
    scope: IssueScope,
    mailPurposeLabel: string,
  ): Promise<SentOtp> {
    await this.lockIssueScope(client, scope);
    await this.assertMayIssue(client, scope);
    return this.sendStored(await this.storeOpenChallenge(client, scope), scope, mailPurposeLabel);
  }

  /**
   * Verifies a challenge code under row lock.
   * Only one concurrent success can consume; failed attempts increment atomically.
   * Failures that mutate state return after COMMIT (do not throw inside the TX).
   */
  async verifyOpenChallenge(input: {
    challengeId: string;
    expectedPurpose: string;
    code: string;
    /** Written together with the use of the code. When it throws, the code stays unused. */
    inSameTransaction?: (client: PoolClient) => Promise<void>;
  }): Promise<void> {
    const { challengeId, expectedPurpose, code } = input;

    type VerifyOutcome = { ok: true } | { ok: false; error: HttpException };

    const outcome = await withTransaction(async (client): Promise<VerifyOutcome> => {
      const challenge = await this.lockChallenge(client, challengeId);
      if (!challenge) {
        return {
          ok: false,
          error: new BadRequestException({ code: "VALIDATION", message: "Challenge invalid" }),
        };
      }
      if (challenge.purpose !== expectedPurpose) {
        return {
          ok: false,
          error: new BadRequestException({
            code: "VALIDATION",
            message: "Challenge purpose mismatch",
          }),
        };
      }
      if (challenge.status !== "open" || challenge.consumed_at) {
        return {
          ok: false,
          error: new BadRequestException({
            code: "VALIDATION",
            message: "Challenge invalid",
          }),
        };
      }
      if (isRestricted(challenge.restricted_until)) {
        return {
          ok: false,
          error: tooManyRequests({
            code: "CHALLENGE_RESTRICTED",
            message: "Verification temporarily restricted. Try again later.",
          }),
        };
      }
      if (isChallengeExpired(new Date(challenge.expires_at))) {
        await client.query(
          `UPDATE auth_challenge SET status = 'expired' WHERE challenge_id = $1 AND status = 'open'`,
          [challenge.challenge_id],
        );
        return {
          ok: false,
          error: new BadRequestException({
            code: "VALIDATION",
            message: "Challenge expired",
          }),
        };
      }

      if (challenge.code_hash !== hashOtp(code)) {
        return this.recordFailedAttempt(client, challenge);
      }

      const consumed = await client.query(
        `UPDATE auth_challenge
         SET consumed_at = NOW(), status = 'consumed'
         WHERE challenge_id = $1
           AND status = 'open'
           AND consumed_at IS NULL
           AND purpose = $2
           AND expires_at > NOW()
           AND (restricted_until IS NULL OR restricted_until <= NOW())
         RETURNING challenge_id`,
        [challenge.challenge_id, expectedPurpose],
      );
      if ((consumed.rowCount ?? 0) !== 1) {
        return {
          ok: false,
          error: new BadRequestException({
            code: "VALIDATION",
            message: "Challenge invalid",
          }),
        };
      }
      await input.inSameTransaction?.(client);
      return { ok: true };
    });

    if (!outcome.ok) {
      throw outcome.error;
    }
  }

  /**
   * Replacement send for the same purpose (§5.2).
   * Invalidates prior open challenge; preserves attempt_count and restricted_until.
   * Delivery address is resolved from account / registration_request — not destination_hint.
   * A registration code is sent inside the transaction: when the message is not sent, the earlier code
   * stays valid. Any other code is sent after the commit.
   */
  async resend(challengeId: string, mailPurposeLabel?: string): Promise<IssuedOtp> {
    let sent: SentOtp | undefined;
    try {
      const sendStored = await withTransaction(async (client) => {
        const next = await this.replaceOpenChallenge(client, challengeId);
        const send = () => this.sendStored(next.stored, next.scope, mailPurposeLabel ?? next.scope.purpose);
        if (next.scope.purpose !== "registration_email_otp") return send;
        const delivery = await send();
        sent = delivery;
        if (!delivery.delivered) {
          throw new ServiceUnavailableException({
            code: "EMAIL_DELIVERY_FAILED",
            message: "The verification email could not be sent.",
            supportPath: "/auth/support",
          });
        }
        return async () => delivery;
      });
      sent = await sendStored();
      return { challengeId: sent.challengeId, delivered: sent.delivered, expiresAt: sent.expiresAt, resendAvailableAt: sent.resendAvailableAt };
    } finally {
      await sent?.recordDelivery();
    }
  }

  /** Closes the open challenge and stores the one that replaces it, with the same attempts and restriction. */
  private async replaceOpenChallenge(
    client: PoolClient,
    challengeId: string,
  ): Promise<{ stored: StoredOtp; scope: IssueScope }> {
    const prior = await this.lockChallenge(client, challengeId);
    if (!prior) {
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
    // Sender-delivered challenges (SMS possession) are never re-sent by email:
    // that would let email access stand in for mobile possession.
    if (SENDER_ONLY_PURPOSES.has(prior.purpose)) {
      throw new BadRequestException({ code: "VALIDATION", message: "Challenge invalid" });
    }

    const deliveryAddress = await this.resolveDeliveryAddress(client, prior);
    if (!deliveryAddress) {
      throw new BadRequestException({ code: "VALIDATION", message: "Challenge invalid" });
    }
    // Since the first message the list of test mailboxes may have changed, or registration on Stage was ended.
    if (prior.purpose === "registration_email_otp") {
      requireMayRegister(deliveryAddress);
      await requireTestRegistrationOpen(queryOn(client));
    }

    const scope: IssueScope = {
      purpose: prior.purpose,
      userAccountId: prior.user_account_id,
      registrationRequestId: prior.registration_request_id,
      deliveryAddress,
    };
    await this.assertMayIssue(client, scope, {
      ignoreCooldownFromChallengeId: prior.challenge_id,
    });

    const cooldown = evaluateSendLimits({
      lastSentAt: new Date(prior.created_at),
      sendsLastHour: 0,
      sendsLastDay: 0,
    });
    if (!cooldown.allowed && cooldown.reason === "cooldown") {
      throw tooManyRequests({
        code: "RATE_LIMITED",
        message: "Please wait before requesting another code.",
      });
    }

    const superseded = await client.query(
      `UPDATE auth_challenge
       SET status = 'superseded', consumed_at = COALESCE(consumed_at, NOW())
       WHERE challenge_id = $1 AND status = 'open'
       RETURNING challenge_id`,
      [prior.challenge_id],
    );
    if ((superseded.rowCount ?? 0) !== 1) {
      throw new BadRequestException({ code: "VALIDATION", message: "Challenge invalid" });
    }

    const stored = await this.storeOpenChallenge(client, scope, {
      attemptCount: prior.attempt_count,
      restrictedUntil: prior.restricted_until,
    });
    return { stored, scope };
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

  /** Stores an open challenge, whose time starts here, behind the lock. Returns its code, which only the delivery may see. */
  private async storeOpenChallenge(
    client: PoolClient,
    scope: IssueScope,
    inherit?: { attemptCount: number; restrictedUntil: Date | null },
  ): Promise<StoredOtp> {
    const now = new Date();
    const code = generateOtpCode();
    const challengeId = uuidv4();
    const expires = challengeExpiresAt(now);
    // destination_hint: do not persist raw delivery address (§2.1F masked).
    // Masking algorithm is an unresolved product decision — store NULL until approved.
    const destinationHint: string | null = null;

    await client.query(
      `INSERT INTO auth_challenge (
        challenge_id, purpose, user_account_id, registration_request_id, destination_hint,
        code_hash, expires_at, created_at, status, attempt_count, send_count, restricted_until, subject_id
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'open',$9,1,$10,$11)`,
      [
        challengeId,
        scope.purpose,
        scope.userAccountId ?? null,
        scope.registrationRequestId ?? null,
        destinationHint,
        hashOtp(code),
        expires.toISOString(),
        now.toISOString(),
        inherit?.attemptCount ?? 0,
        inherit?.restrictedUntil
          ? new Date(inherit.restrictedUntil).toISOString()
          : null,
        scope.subjectId ?? null,
      ],
    );

    return { challengeId, code, issuedAt: now, expires };
  }

  private async sendStored(
    { challengeId, code, issuedAt, expires }: StoredOtp,
    scope: IssueScope,
    mailPurposeLabel: string,
  ): Promise<SentOtp> {
    const sendResult = await sendOtpEmail(
      scope.deliveryAddress,
      mailPurposeLabel,
      code,
    );

    // D-133: record registration verification-email attempts only.
    // Recording failure must not fail challenge issuance (see recordRegistrationEmailDeliveryAttempt).
    // attempted_at is the post-send outcome time (immutable thereafter; retention clock).
    const attemptedAt = new Date();
    const recordDelivery = async (): Promise<void> => {
      if (scope.purpose !== "registration_email_otp") return;
      if (sendResult.delivered) {
        await recordRegistrationEmailDeliveryAttempt({
          challengeId,
          registrationRequestId: scope.registrationRequestId ?? null,
          recipientEmail: scope.deliveryAddress,
          status: "smtp_accepted",
          attemptedAt,
        });
      } else if (sendResult.reason === "smtp_unconfigured") {
        await recordRegistrationEmailDeliveryAttempt({
          challengeId,
          registrationRequestId: scope.registrationRequestId ?? null,
          recipientEmail: scope.deliveryAddress,
          status: "smtp_unconfigured",
          errorCode: "smtp_unconfigured",
          errorDetail: "SMTP is not configured",
          attemptedAt,
        });
      } else {
        const sanitized = sanitizeSmtpFailure(sendResult.error);
        await recordRegistrationEmailDeliveryAttempt({
          challengeId,
          registrationRequestId: scope.registrationRequestId ?? null,
          recipientEmail: scope.deliveryAddress,
          status: "smtp_send_failed",
          errorCode: sanitized.errorCode,
          errorDetail: sanitized.errorDetail,
          attemptedAt,
        });
      }
    };

    return {
      recordDelivery,
      challengeId,
      delivered: sendResult.delivered,
      expiresAt: expires.toISOString(),
      resendAvailableAt: new Date(issuedAt.getTime() + OTP_RESEND_MIN_INTERVAL_MS).toISOString(),
    };
  }

  private async recordFailedAttempt(
    client: PoolClient,
    challenge: ChallengeRow,
  ): Promise<{ ok: false; error: HttpException }> {
    const now = new Date();
    const updated = await client.query<{
      attempt_count: number;
      status: string;
      restricted_until: Date | null;
    }>(
      `UPDATE auth_challenge
       SET
         attempt_count = attempt_count + 1,
         status = CASE
           WHEN attempt_count + 1 >= $1 THEN 'closed_max_attempts'
           ELSE status
         END,
         restricted_until = CASE
           WHEN attempt_count + 1 >= $1 THEN $2::timestamptz
           ELSE restricted_until
         END
       WHERE challenge_id = $3
         AND status = 'open'
         AND consumed_at IS NULL
       RETURNING attempt_count, status, restricted_until`,
      [
        OTP_MAX_FAILED_ATTEMPTS,
        new Date(now.getTime() + OTP_RESTRICTION_MS).toISOString(),
        challenge.challenge_id,
      ],
    );

    const row = updated.rows[0];
    if (!row) {
      return {
        ok: false,
        error: new BadRequestException({
          code: "VALIDATION",
          message: "Challenge invalid",
        }),
      };
    }

    if (row.status === "closed_max_attempts" && row.restricted_until) {
      await this.stampPurposeRestriction(client, challenge, new Date(row.restricted_until));
      return {
        ok: false,
        error: tooManyRequests({
          code: "CHALLENGE_RESTRICTED",
          message: "Too many failed attempts. Try again after the restriction period.",
        }),
      };
    }

    return {
      ok: false,
      error: new BadRequestException({
        code: "VALIDATION",
        message: "Invalid code",
      }),
    };
  }

  private async assertMayIssue(
    client: PoolClient,
    scope: IssueScope,
    opts?: { ignoreCooldownFromChallengeId?: string },
  ): Promise<void> {
    const now = new Date();
    const restriction = await this.findActiveRestriction(client, scope);
    if (restriction && isRestricted(restriction, now)) {
      throw tooManyRequests({
        code: "CHALLENGE_RESTRICTED",
        message: "Verification temporarily restricted. Try again later.",
      });
    }

    const { lastSentAt, sendsLastHour, sendsLastDay } = await this.sendStats(client, scope);
    const decision = evaluateSendLimits({
      lastSentAt:
        opts?.ignoreCooldownFromChallengeId && lastSentAt ? null : lastSentAt,
      sendsLastHour,
      sendsLastDay,
      now,
    });
    if (!decision.allowed) {
      // The cooldown end is not secret: it lets the code page count down instead of
      // offering a resend that the server will refuse again.
      const cooldownEnds =
        decision.reason === "cooldown" && lastSentAt
          ? new Date(lastSentAt.getTime() + OTP_RESEND_MIN_INTERVAL_MS).toISOString()
          : undefined;
      throw tooManyRequests({
        code: "RATE_LIMITED",
        message:
          decision.reason === "cooldown"
            ? "Please wait before requesting another code."
            : "Too many verification codes requested. Try again later.",
        ...(cooldownEnds ? { resendAvailableAt: cooldownEnds } : {}),
      });
    }
    if (scope.subjectId) await this.assertAccountMayIssue(client, scope);
    if (scope.purpose === "registration_email_otp") await this.assertMailboxMayIssue(client, scope.deliveryAddress);
  }

  /** Limits by destination (§5.2): every registration request is a subject of its own, the mailbox behind them is one. */
  private async assertMailboxMayIssue(client: PoolClient, deliveryAddress: string): Promise<void> {
    const asked = countedMailbox(deliveryAddress);
    if (!asked) throw new BadRequestException({ code: "VALIDATION", message: "Invalid email address" });
    const refuse = () => tooManyRequests({ code: "RATE_LIMITED", message: "Too many verification codes requested. Try again later." });
    // The message is sent inside this transaction, so a second request is refused and does not wait with its connection.
    const { rows: [lock] } = await client.query<{ free: boolean }>(
      `SELECT pg_try_advisory_xact_lock(hashtext('registration_mailbox'), hashtext($1)) AS free`, [asked.mailbox]);
    if (!lock.free) throw refuse();
    // The database finds the same name at any domain; which of them is the same mailbox is decided here.
    // A failed attempt leaves no challenge, but the message may have arrived: its delivery record counts as well.
    const { rows } = await client.query<{ email: string; hour: number; day: number }>(
      `SELECT email, COUNT(*) FILTER (WHERE at > NOW() - INTERVAL '1 hour')::int AS hour, COUNT(*)::int AS day
       FROM (
         SELECT r.email, c.created_at AS at FROM auth_challenge c JOIN registration_request r USING (registration_request_id) WHERE c.purpose = $1
         UNION ALL
         SELECT recipient_email, attempted_at FROM registration_email_delivery_attempt WHERE status = 'smtp_send_failed'
       ) attempts
       WHERE at > NOW() - INTERVAL '24 hours' AND replace(split_part(split_part(lower(email), '@', 1), '+', 1), '.', '') = $2
       GROUP BY email`,
      ["registration_email_otp", asked.name]);
    const sent = { address: { hour: 0, day: 0 }, mailbox: { hour: 0, day: 0 } };
    for (const row of rows) {
      const earlier = countedMailbox(row.email);
      for (const by of ["address", "mailbox"] as const) {
        if (earlier?.[by] !== asked[by]) continue;
        sent[by].hour += row.hour;
        sent[by].day += row.day;
      }
    }
    if (sent.address.hour >= OTP_MAX_SENDS_PER_HOUR || sent.address.day >= OTP_MAX_SENDS_PER_DAY
      || sent.mailbox.hour >= OTP_MAILBOX_MAX_SENDS_PER_HOUR || sent.mailbox.day >= OTP_MAILBOX_MAX_SENDS_PER_DAY) throw refuse();
  }

  /** Limits that count per subject would let an account with many subjects ask for any number of messages. */
  private async assertAccountMayIssue(client: PoolClient, scope: IssueScope): Promise<void> {
    const { rows } = await client.query<{ hour: string; day: string }>(
      `SELECT COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '1 hour')::text AS hour, COUNT(*)::text AS day
       FROM auth_challenge WHERE purpose = $1 AND user_account_id = $2 AND created_at > NOW() - INTERVAL '24 hours'`,
      [scope.purpose, scope.userAccountId ?? null],
    );
    if (Number(rows[0].hour) >= OTP_ACCOUNT_MAX_SENDS_PER_HOUR || Number(rows[0].day) >= OTP_ACCOUNT_MAX_SENDS_PER_DAY) {
      throw tooManyRequests({ code: "RATE_LIMITED", message: "Too many verification codes requested. Try again later." });
    }
  }

  /**
   * One at a time for the same purpose + account/registration, and then for the subject: issuing, checking
   * and sending again. The limits are therefore read after the result of a check that was running.
   */
  private async lockIssueScope(client: PoolClient, scope: Omit<IssueScope, "deliveryAddress">): Promise<void> {
    const subject =
      scope.userAccountId ?? scope.registrationRequestId ?? "unscoped";
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`, [
      scope.purpose,
      subject.toLowerCase(),
    ]);
    if (scope.subjectId) await this.lockSubject(client, scope.purpose, scope.subjectId);
  }

  /** The row of one code, behind the lock of its scope. Always in this order, or two calls could block each other. */
  private async lockChallenge(client: PoolClient, challengeId: string): Promise<ChallengeRow | undefined> {
    const { rows } = await client.query<ChallengeRow>(`SELECT * FROM auth_challenge WHERE challenge_id = $1`, [challengeId]);
    const found = rows[0];
    if (!found) return undefined;
    // What a code belongs to never changes.
    await this.lockIssueScope(client, {
      purpose: found.purpose, userAccountId: found.user_account_id, registrationRequestId: found.registration_request_id, subjectId: found.subject_id,
    });
    return (await client.query<ChallengeRow>(`SELECT * FROM auth_challenge WHERE challenge_id = $1 FOR UPDATE`, [challengeId])).rows[0];
  }

  private async lockSubject(client: PoolClient, purpose: string, subjectId: string): Promise<void> {
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`, [purpose, subjectId.toLowerCase()]);
  }

  private subjectPredicate(
    userParam: string,
    regParam: string,
    subjectParam: string,
  ): string {
    return `CASE WHEN ${subjectParam}::uuid IS NOT NULL THEN subject_id = ${subjectParam} ELSE (
      (${userParam}::uuid IS NOT NULL AND user_account_id = ${userParam})
      OR (${regParam}::uuid IS NOT NULL AND registration_request_id = ${regParam})
    ) END`;
  }

  private async findActiveRestriction(
    client: PoolClient,
    scope: IssueScope,
  ): Promise<Date | null> {
    const { rows } = await client.query<{ restricted_until: Date }>(
      `SELECT restricted_until FROM auth_challenge
       WHERE purpose = $1
         AND restricted_until IS NOT NULL
         AND restricted_until > NOW()
         AND ${this.subjectPredicate("$2", "$3", "$4")}
       ORDER BY restricted_until DESC
       LIMIT 1`,
      [scope.purpose, scope.userAccountId ?? null, scope.registrationRequestId ?? null, scope.subjectId ?? null],
    );
    return rows[0]?.restricted_until ?? null;
  }

  private async sendStats(
    client: PoolClient,
    scope: IssueScope,
  ): Promise<{
    lastSentAt: Date | null;
    sendsLastHour: number;
    sendsLastDay: number;
  }> {
    const { rows } = await client.query<{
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
         AND ${this.subjectPredicate("$2", "$3", "$4")}`,
      [scope.purpose, scope.userAccountId ?? null, scope.registrationRequestId ?? null, scope.subjectId ?? null],
    );
    const row = rows[0];
    return {
      lastSentAt: row?.last_sent ? new Date(row.last_sent) : null,
      sendsLastHour: Number(row?.sends_hour ?? 0),
      sendsLastDay: Number(row?.sends_day ?? 0),
    };
  }

  private async stampPurposeRestriction(
    client: PoolClient,
    challenge: ChallengeRow,
    restrictedUntil: Date,
  ): Promise<void> {
    await client.query(
      `UPDATE auth_challenge
       SET restricted_until = GREATEST(COALESCE(restricted_until, $1::timestamptz), $1::timestamptz)
       WHERE purpose = $2
         AND ${this.subjectPredicate("$3", "$4", "$5")}
         AND status IN ('open', 'closed_max_attempts', 'expired', 'superseded')`,
      [
        restrictedUntil.toISOString(),
        challenge.purpose,
        challenge.user_account_id,
        challenge.registration_request_id,
        challenge.subject_id,
      ],
    );
  }

  /** Resolve send destination from durable account / registration rows — not destination_hint. */
  private async resolveDeliveryAddress(
    client: PoolClient,
    challenge: ChallengeRow,
  ): Promise<string | null> {
    if (challenge.user_account_id) {
      const { rows } = await client.query<{ email: string }>(
        `SELECT email FROM user_account WHERE user_account_id = $1`,
        [challenge.user_account_id],
      );
      return rows[0]?.email ?? null;
    }
    if (challenge.registration_request_id) {
      const { rows } = await client.query<{ email: string }>(
        `SELECT email FROM registration_request WHERE registration_request_id = $1`,
        [challenge.registration_request_id],
      );
      return rows[0]?.email ?? null;
    }
    return null;
  }
}
