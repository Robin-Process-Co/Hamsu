/**
 * OTP lifecycle constants and pure helpers from
 * user-registration-authentication.md §5.2 / data-models.md §2.1F.
 * No secrets or OTP plaintext belong here.
 */

/** Validity: five minutes from issuance (§5.2). */
export const OTP_TTL_MS = 5 * 60 * 1000;

/** Maximum failed verification attempts per challenge (§5.2). */
export const OTP_MAX_FAILED_ATTEMPTS = 5;

/** After max failures: 15-minute restriction on new challenges for same purpose (§5.2). */
export const OTP_RESTRICTION_MS = 15 * 60 * 1000;

/** Minimum interval between sends for the same purpose/identifier (§5.2). */
export const OTP_RESEND_MIN_INTERVAL_MS = 60 * 1000;

/** Max sends per hour per account/registration request and purpose (§5.2). */
export const OTP_MAX_SENDS_PER_HOUR = 5;

/** Max sends per 24 hours per account/registration request and purpose (§5.2). */
export const OTP_MAX_SENDS_PER_DAY = 10;

/**
 * Codes of one purpose for one account, where the limits above count per subject and not per account
 * (result confirmation, D-291). Technical values, not owner decisions.
 */
export const OTP_ACCOUNT_MAX_SENDS_PER_HOUR = 20;
export const OTP_ACCOUNT_MAX_SENDS_PER_DAY = 50;

/**
 * Registration codes for one mailbox, over all registration requests (§5.2, by destination). The limits per request
 * hold for an address as well; these hold for all `+tag` forms of it together. Technical values.
 */
export const OTP_MAILBOX_MAX_SENDS_PER_HOUR = 20;
export const OTP_MAILBOX_MAX_SENDS_PER_DAY = 50;

export type ChallengeStatus =
  | "open"
  | "consumed"
  | "expired"
  | "closed_max_attempts"
  | "superseded";

export type AttemptOutcome = {
  nextAttemptCount: number;
  status: ChallengeStatus;
  restrictedUntil: Date | null;
};

/** Whether the challenge code window has elapsed. */
export function isChallengeExpired(expiresAt: Date, now: Date = new Date()): boolean {
  return expiresAt.getTime() <= now.getTime();
}

/** Whether a purpose-level restriction blocks issuing a new challenge. */
export function isRestricted(restrictedUntil: Date | null | undefined, now: Date = new Date()): boolean {
  if (!restrictedUntil) return false;
  return restrictedUntil.getTime() > now.getTime();
}

/**
 * Apply one failed verification attempt.
 * On the 5th failure: close challenge and set 15-minute restriction.
 */
export function applyFailedAttempt(
  currentAttemptCount: number,
  now: Date = new Date(),
): AttemptOutcome {
  const nextAttemptCount = currentAttemptCount + 1;
  if (nextAttemptCount >= OTP_MAX_FAILED_ATTEMPTS) {
    return {
      nextAttemptCount,
      status: "closed_max_attempts",
      restrictedUntil: new Date(now.getTime() + OTP_RESTRICTION_MS),
    };
  }
  return {
    nextAttemptCount,
    status: "open",
    restrictedUntil: null,
  };
}

/** True when enough time has passed since the last send (≥ 60s). */
export function canSendAfterCooldown(
  lastSentAt: Date | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!lastSentAt) return true;
  return now.getTime() - lastSentAt.getTime() >= OTP_RESEND_MIN_INTERVAL_MS;
}

export type SendLimitDecision =
  | { allowed: true }
  | { allowed: false; reason: "cooldown" | "hourly_cap" | "daily_cap" };

/**
 * Evaluate send throttles for a purpose+identifier window.
 * `sendsLastHour` / `sendsLastDay` count prior sends (not including the pending one).
 */
export function evaluateSendLimits(input: {
  lastSentAt: Date | null | undefined;
  sendsLastHour: number;
  sendsLastDay: number;
  now?: Date;
}): SendLimitDecision {
  const now = input.now ?? new Date();
  if (!canSendAfterCooldown(input.lastSentAt, now)) {
    return { allowed: false, reason: "cooldown" };
  }
  if (input.sendsLastHour >= OTP_MAX_SENDS_PER_HOUR) {
    return { allowed: false, reason: "hourly_cap" };
  }
  if (input.sendsLastDay >= OTP_MAX_SENDS_PER_DAY) {
    return { allowed: false, reason: "daily_cap" };
  }
  return { allowed: true };
}

export function challengeExpiresAt(issuedAt: Date = new Date()): Date {
  return new Date(issuedAt.getTime() + OTP_TTL_MS);
}
