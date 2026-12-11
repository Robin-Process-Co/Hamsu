import { strict as assert } from "assert";
import {
  OTP_MAX_FAILED_ATTEMPTS,
  OTP_MAX_SENDS_PER_DAY,
  OTP_MAX_SENDS_PER_HOUR,
  OTP_RESEND_MIN_INTERVAL_MS,
  OTP_RESTRICTION_MS,
  OTP_TTL_MS,
  applyFailedAttempt,
  canSendAfterCooldown,
  challengeExpiresAt,
  evaluateSendLimits,
  isChallengeExpired,
  isRestricted,
} from "./otp-policy";

function run() {
  const t0 = new Date("2026-01-01T12:00:00.000Z");

  // TTL = 5 minutes
  assert.equal(OTP_TTL_MS, 5 * 60 * 1000);
  const expires = challengeExpiresAt(t0);
  assert.equal(expires.getTime() - t0.getTime(), OTP_TTL_MS);
  assert.equal(isChallengeExpired(expires, new Date(t0.getTime() + OTP_TTL_MS - 1)), false);
  assert.equal(isChallengeExpired(expires, new Date(t0.getTime() + OTP_TTL_MS)), true);

  // Failed attempts → close on 5th + 15m restriction
  assert.equal(OTP_MAX_FAILED_ATTEMPTS, 5);
  let state = applyFailedAttempt(0, t0);
  assert.equal(state.nextAttemptCount, 1);
  assert.equal(state.status, "open");
  assert.equal(state.restrictedUntil, null);

  state = applyFailedAttempt(3, t0);
  assert.equal(state.nextAttemptCount, 4);
  assert.equal(state.status, "open");

  state = applyFailedAttempt(4, t0);
  assert.equal(state.nextAttemptCount, 5);
  assert.equal(state.status, "closed_max_attempts");
  assert.ok(state.restrictedUntil);
  assert.equal(
    state.restrictedUntil!.getTime() - t0.getTime(),
    OTP_RESTRICTION_MS,
  );
  assert.equal(isRestricted(state.restrictedUntil, t0), true);
  assert.equal(
    isRestricted(state.restrictedUntil, new Date(t0.getTime() + OTP_RESTRICTION_MS + 1)),
    false,
  );

  // 60s cooldown
  assert.equal(OTP_RESEND_MIN_INTERVAL_MS, 60 * 1000);
  assert.equal(canSendAfterCooldown(t0, new Date(t0.getTime() + 59_000)), false);
  assert.equal(canSendAfterCooldown(t0, new Date(t0.getTime() + 60_000)), true);
  assert.equal(canSendAfterCooldown(null, t0), true);

  // Hourly / daily caps
  assert.equal(OTP_MAX_SENDS_PER_HOUR, 5);
  assert.equal(OTP_MAX_SENDS_PER_DAY, 10);
  assert.deepEqual(
    evaluateSendLimits({ lastSentAt: null, sendsLastHour: 4, sendsLastDay: 4, now: t0 }),
    { allowed: true },
  );
  assert.deepEqual(
    evaluateSendLimits({ lastSentAt: null, sendsLastHour: 5, sendsLastDay: 5, now: t0 }),
    { allowed: false, reason: "hourly_cap" },
  );
  assert.deepEqual(
    evaluateSendLimits({ lastSentAt: null, sendsLastHour: 0, sendsLastDay: 10, now: t0 }),
    { allowed: false, reason: "daily_cap" },
  );
  assert.deepEqual(
    evaluateSendLimits({
      lastSentAt: t0,
      sendsLastHour: 0,
      sendsLastDay: 0,
      now: new Date(t0.getTime() + 30_000),
    }),
    { allowed: false, reason: "cooldown" },
  );

  // Resend must not conceptually reset attempts: applyFailedAttempt is cumulative by input count.
  const afterResendInherited = applyFailedAttempt(2, t0);
  assert.equal(afterResendInherited.nextAttemptCount, 3);
  assert.equal(afterResendInherited.status, "open");

  // eslint-disable-next-line no-console
  console.log("identity-service otp-policy (§5.2) tests passed");
}

run();
