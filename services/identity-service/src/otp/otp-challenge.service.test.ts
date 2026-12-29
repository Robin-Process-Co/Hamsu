/**
 * Persistence-backed OTP lifecycle tests (§5.2).
 * Requires DATABASE_URL (provided by CI postgres service).
 * Never prints OTP plaintext or full destination addresses.
 */
import { strict as assert } from "assert";
import { HttpException, HttpStatus } from "@nestjs/common";
import { query, withTransaction } from "../db";
import { OtpChallengeService } from "./otp-challenge.service";
import { RegistrationService } from "../registration.service";
import {
  OTP_MAX_FAILED_ATTEMPTS,
  OTP_TTL_MS,
  challengeExpiresAt,
} from "./otp-policy";
import {
  closePool,
  insertOpenChallengeFixture,
  resetIdentitySchemaForTests,
  seedRegistrationRequest,
  seedUserAccount,
} from "./otp-test-harness";

const PURPOSE = "registration_email_otp";
const SIGN_IN = "sign_in";

function isHttp(err: unknown, status: number, code?: string): boolean {
  if (!(err instanceof HttpException)) return false;
  if (err.getStatus() !== status) return false;
  if (!code) return true;
  const body = err.getResponse();
  if (typeof body === "object" && body && "code" in body) {
    return (body as { code: string }).code === code;
  }
  return false;
}

async function run() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required for otp-challenge.service.test.ts");
  }

  await resetIdentitySchemaForTests();
  const otp = new OtpChallengeService();

  // --- Expiry boundary (5 minutes) ---
  {
    const { registrationRequestId } = await seedRegistrationRequest("exp");
    const issuedAt = new Date("2026-06-01T12:00:00.000Z");
    const { challengeId } = await insertOpenChallengeFixture({
      purpose: PURPOSE,
      registrationRequestId,
      plaintextCode: "111111",
      issuedAt,
      expiresAt: challengeExpiresAt(issuedAt),
    });
    // Exactly at expiry → expired
    // Freeze wall clock by setting expires_at in the past relative to NOW()
    await query(
      `UPDATE auth_challenge SET expires_at = NOW() - INTERVAL '1 second' WHERE challenge_id = $1`,
      [challengeId],
    );
    await assert.rejects(
      () =>
        otp.verifyOpenChallenge({
          challengeId,
          expectedPurpose: PURPOSE,
          code: "111111",
        }),
      (err: unknown) => isHttp(err, 400),
    );
    const after = await otp.loadById(challengeId);
    assert.equal(after?.status, "expired");
  }

  // Still-valid window (expires in future)
  {
    const { registrationRequestId } = await seedRegistrationRequest("valid");
    const { challengeId } = await insertOpenChallengeFixture({
      purpose: PURPOSE,
      registrationRequestId,
      plaintextCode: "222222",
      expiresAt: new Date(Date.now() + OTP_TTL_MS),
    });
    await otp.verifyOpenChallenge({
      challengeId,
      expectedPurpose: PURPOSE,
      code: "222222",
    });
    const after = await otp.loadById(challengeId);
    assert.equal(after?.status, "consumed");
    assert.ok(after?.consumed_at);
  }

  // --- Failed attempts persist; 5th closes + restricts new issue ---
  {
    const { registrationRequestId } = await seedRegistrationRequest("attempts");
    const { challengeId } = await insertOpenChallengeFixture({
      purpose: PURPOSE,
      registrationRequestId,
      plaintextCode: "333333",
      attemptCount: 0,
    });
    for (let i = 1; i < OTP_MAX_FAILED_ATTEMPTS; i++) {
      await assert.rejects(
        () =>
          otp.verifyOpenChallenge({
            challengeId,
            expectedPurpose: PURPOSE,
            code: "000000",
          }),
        (err: unknown) => isHttp(err, 400),
      );
      const row = await otp.loadById(challengeId);
      assert.equal(row?.attempt_count, i);
      assert.equal(row?.status, "open");
    }
    await assert.rejects(
      () =>
        otp.verifyOpenChallenge({
          challengeId,
          expectedPurpose: PURPOSE,
          code: "000000",
        }),
      (err: unknown) => isHttp(err, HttpStatus.TOO_MANY_REQUESTS, "CHALLENGE_RESTRICTED"),
    );
    const closed = await otp.loadById(challengeId);
    assert.equal(closed?.status, "closed_max_attempts");
    assert.equal(closed?.attempt_count, OTP_MAX_FAILED_ATTEMPTS);
    assert.ok(closed?.restricted_until);

    await assert.rejects(
      () =>
        otp.issueNewChallenge(
          {
            purpose: PURPOSE,
            registrationRequestId,
            deliveryAddress: "attempts@example.test",
          },
          "test",
        ),
      (err: unknown) => isHttp(err, HttpStatus.TOO_MANY_REQUESTS, "CHALLENGE_RESTRICTED"),
    );
  }

  // --- Resend preserves attempts; supersedes prior ---
  {
    const { registrationRequestId } = await seedRegistrationRequest("resend");
    const issuedAt = new Date(Date.now() - 61_000);
    const { challengeId } = await insertOpenChallengeFixture({
      purpose: PURPOSE,
      registrationRequestId,
      plaintextCode: "444444",
      issuedAt,
      attemptCount: 2,
    });
    try {
      const { challengeId: nextId } = await otp.resend(challengeId, "test");
      assert.notEqual(nextId, challengeId);
      const prior = await otp.loadById(challengeId);
      const next = await otp.loadById(nextId);
      assert.equal(prior?.status, "superseded");
      assert.equal(next?.attempt_count, 2);
      assert.equal(next?.status, "open");
      await assert.rejects(
        () =>
          otp.verifyOpenChallenge({
            challengeId,
            expectedPurpose: PURPOSE,
            code: "444444",
          }),
        (err: unknown) => isHttp(err, 400),
      );
    } catch (err) {
      assert.equal(
        isHttp(err, HttpStatus.SERVICE_UNAVAILABLE, "EMAIL_DELIVERY_FAILED"),
        true,
      );
      const prior = await otp.loadById(challengeId);
      assert.equal(prior?.status, "open");
      assert.equal(prior?.attempt_count, 2);
    }
  }

  // --- Wrong purpose / consumed rejection ---
  {
    const { registrationRequestId } = await seedRegistrationRequest("purpose");
    const { challengeId } = await insertOpenChallengeFixture({
      purpose: PURPOSE,
      registrationRequestId,
      plaintextCode: "555555",
    });
    await assert.rejects(
      () =>
        otp.verifyOpenChallenge({
          challengeId,
          expectedPurpose: SIGN_IN,
          code: "555555",
        }),
      (err: unknown) => isHttp(err, 400),
    );
    await otp.verifyOpenChallenge({
      challengeId,
      expectedPurpose: PURPOSE,
      code: "555555",
    });
    await assert.rejects(
      () =>
        otp.verifyOpenChallenge({
          challengeId,
          expectedPurpose: PURPOSE,
          code: "555555",
        }),
      (err: unknown) => isHttp(err, 400),
    );
  }

  // --- destination_hint not stored as raw delivery address ---
  {
    const { userAccountId } = await seedUserAccount("hint");
    const { challengeId } = await otp.issueNewChallenge(
      {
        purpose: SIGN_IN,
        userAccountId,
        deliveryAddress: "hint@example.test",
      },
      "test",
    );
    const row = await otp.loadById(challengeId);
    assert.equal(row?.destination_hint, null);
    assert.equal(row?.user_account_id, userAccountId);
  }

  // --- 60s cooldown across issue ---
  {
    const { userAccountId } = await seedUserAccount("cool");
    await otp.issueNewChallenge(
      { purpose: SIGN_IN, userAccountId, deliveryAddress: "cool@example.test" },
      "test",
    );
    await assert.rejects(
      () =>
        otp.issueNewChallenge(
          { purpose: SIGN_IN, userAccountId, deliveryAddress: "cool@example.test" },
          "test",
        ),
      (err: unknown) => {
        if (!isHttp(err, HttpStatus.TOO_MANY_REQUESTS, "RATE_LIMITED")) return false;
        // The cooldown end is returned so the code page can count down (TASK 13A).
        const at = Date.parse(String((err as HttpException).getResponse() && ((err as HttpException).getResponse() as { resendAvailableAt?: string }).resendAvailableAt));
        return at > Date.now() && at <= Date.now() + 61_000;
      },
    );
  }

  // --- Hourly cap (5) across replacements / new rows ---
  {
    const { userAccountId } = await seedUserAccount("hourly");
    const base = Date.now() - 120_000;
    for (let i = 0; i < 5; i++) {
      await insertOpenChallengeFixture({
        purpose: SIGN_IN,
        userAccountId,
        plaintextCode: `10000${i}`,
        issuedAt: new Date(base + i * 1000),
        status: "superseded",
      });
    }
    await assert.rejects(
      () =>
        otp.issueNewChallenge(
          { purpose: SIGN_IN, userAccountId, deliveryAddress: "hourly@example.test" },
          "test",
        ),
      (err: unknown) => isHttp(err, HttpStatus.TOO_MANY_REQUESTS, "RATE_LIMITED"),
    );
  }

  // --- Concurrent successful consumption: exactly one wins ---
  {
    const { registrationRequestId } = await seedRegistrationRequest("concok");
    const { challengeId } = await insertOpenChallengeFixture({
      purpose: PURPOSE,
      registrationRequestId,
      plaintextCode: "666666",
    });
    const results = await Promise.allSettled([
      otp.verifyOpenChallenge({
        challengeId,
        expectedPurpose: PURPOSE,
        code: "666666",
      }),
      otp.verifyOpenChallenge({
        challengeId,
        expectedPurpose: PURPOSE,
        code: "666666",
      }),
    ]);
    const fulfilled = results.filter((r) => r.status === "fulfilled").length;
    const rejected = results.filter((r) => r.status === "rejected").length;
    assert.equal(fulfilled, 1);
    assert.equal(rejected, 1);
    const row = await otp.loadById(challengeId);
    assert.equal(row?.status, "consumed");
  }

  // --- Concurrent failed attempts: no lost increments; 5th still closes ---
  {
    const { registrationRequestId } = await seedRegistrationRequest("concfail");
    const { challengeId } = await insertOpenChallengeFixture({
      purpose: PURPOSE,
      registrationRequestId,
      plaintextCode: "777777",
      attemptCount: 3,
    });
    const results = await Promise.allSettled([
      otp.verifyOpenChallenge({
        challengeId,
        expectedPurpose: PURPOSE,
        code: "000000",
      }),
      otp.verifyOpenChallenge({
        challengeId,
        expectedPurpose: PURPOSE,
        code: "000001",
      }),
    ]);
    assert.equal(results.filter((r) => r.status === "rejected").length, 2);
    const row = await otp.loadById(challengeId);
    assert.equal(row?.attempt_count, 5);
    assert.equal(row?.status, "closed_max_attempts");
    assert.ok(row?.restricted_until);
  }

  // --- A new code asked for during the fifth wrong attempt meets the restriction ---
  {
    const { userAccountId } = await seedUserAccount("fifth");
    const { challengeId } = await insertOpenChallengeFixture({
      purpose: SIGN_IN,
      userAccountId,
      plaintextCode: "888888",
      attemptCount: OTP_MAX_FAILED_ATTEMPTS - 1,
      issuedAt: new Date(Date.now() - 2 * 60_000),
    });
    const waiting = async (n: number) => {
      for (let i = 0; i < 200; i += 1) {
        const { rows } = await query<{ n: string }>(
          `SELECT count(*) AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`,
        );
        if (Number(rows[0].n) >= n) return;
        await new Promise((r) => setTimeout(r, 25));
      }
      throw new Error("the statement did not wait");
    };
    const refusal = (work: Promise<unknown>) => work.then(() => null, (err: unknown) => err);
    const racing: { fifth?: Promise<unknown>; renewed?: Promise<unknown> } = {};
    await withTransaction(async (client) => {
      await client.query(`SELECT 1 FROM auth_challenge WHERE challenge_id = $1 FOR UPDATE`, [challengeId]);
      racing.fifth = refusal(otp.verifyOpenChallenge({ challengeId, expectedPurpose: SIGN_IN, code: "000000" }));
      await waiting(1);
      racing.renewed = refusal(otp.issueNewChallenge({ purpose: SIGN_IN, userAccountId, deliveryAddress: "fifth@example.test" }, "test"));
      await waiting(2);
    });
    for (const outcome of [await racing.fifth, await racing.renewed]) {
      assert.ok(isHttp(outcome, HttpStatus.TOO_MANY_REQUESTS, "CHALLENGE_RESTRICTED"));
    }
    const { rows } = await query<{ c: string }>(`SELECT COUNT(*)::text AS c FROM auth_challenge WHERE user_account_id = $1`, [userAccountId]);
    assert.equal(Number(rows[0].c), 1);
  }

  // --- Concurrent issuance: cannot exceed cooldown (second blocked) ---
  {
    const { userAccountId } = await seedUserAccount("concissue");
    const results = await Promise.allSettled([
      otp.issueNewChallenge(
        { purpose: SIGN_IN, userAccountId, deliveryAddress: "concissue@example.test" },
        "test",
      ),
      otp.issueNewChallenge(
        { purpose: SIGN_IN, userAccountId, deliveryAddress: "concissue@example.test" },
        "test",
      ),
    ]);
    const ok = results.filter((r) => r.status === "fulfilled").length;
    const blocked = results.filter((r) => r.status === "rejected").length;
    assert.equal(ok, 1);
    assert.equal(blocked, 1);
    const { rows } = await query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM auth_challenge
       WHERE user_account_id = $1 AND purpose = $2`,
      [userAccountId, SIGN_IN],
    );
    assert.equal(Number(rows[0].c), 1);
  }

  // --- D-133: registration send records a delivery attempt (SMTP typically unconfigured in CI) ---
  {
    const { registrationRequestId } = await seedRegistrationRequest("deliv");
    const issued = await otp.issueNewChallenge(
      {
        purpose: PURPOSE,
        registrationRequestId,
        deliveryAddress: "deliv@example.test",
      },
      "registration email verification",
    );
    const { rows } = await query<{
      recipient_email: string;
      status: string;
      error_code: string | null;
      error_detail: string | null;
    }>(
      `SELECT recipient_email, status, error_code, error_detail
       FROM registration_email_delivery_attempt
       WHERE challenge_id = $1`,
      [issued.challengeId],
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0].recipient_email, "deliv@example.test");
    assert.ok(
      rows[0].status === "smtp_unconfigured" ||
        rows[0].status === "smtp_accepted" ||
        rows[0].status === "smtp_send_failed",
    );
    const payload = JSON.stringify(rows[0]);
    assert.equal(payload.includes("111111"), false);
    assert.equal(/password|secret|token=/i.test(payload), false);

    // Sign-in OTP must not write registration delivery rows.
    const before = await query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM registration_email_delivery_attempt`,
    );
    const { userAccountId } = await seedUserAccount("nosignindeliv");
    await otp.issueNewChallenge(
      {
        purpose: SIGN_IN,
        userAccountId,
        deliveryAddress: "nosignindeliv@example.test",
      },
      "sign-in",
    );
    const after = await query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM registration_email_delivery_attempt`,
    );
    assert.equal(Number(after.rows[0].c), Number(before.rows[0].c));
  }

  // --- D-133: retention cleanup removes only expired rows ---
  {
    const { cleanupExpiredRegistrationEmailDeliveryAttempts } = await import(
      "../registration-email-delivery"
    );
    // Freeze the cleanup clock so exact-equality boundary is not raced by wall time.
    const frozenNow = new Date("2026-12-13T12:00:00.000Z");
    const msDay = 24 * 60 * 60 * 1000;
    const at = (daysAgo: number, extraMs = 0) =>
      new Date(frozenNow.getTime() - daysAgo * msDay + extraMs).toISOString();
    await query(
      `INSERT INTO registration_email_delivery_attempt (
         attempt_id, challenge_id, registration_request_id, recipient_email,
         status, error_code, error_detail, attempted_at
       ) VALUES
       (gen_random_uuid(), NULL, NULL, 'old@example.test', 'smtp_accepted', NULL, NULL, $1),
       (gen_random_uuid(), NULL, NULL, 'just-expired@example.test', 'smtp_accepted', NULL, NULL, $2),
       (gen_random_uuid(), NULL, NULL, 'boundary@example.test', 'smtp_accepted', NULL, NULL, $3),
       (gen_random_uuid(), NULL, NULL, 'inside@example.test', 'smtp_accepted', NULL, NULL, $4),
       (gen_random_uuid(), NULL, NULL, 'new@example.test', 'smtp_accepted', NULL, NULL, $5)`,
      [
        at(181),
        at(180, -1000), // 180 days + 1s ago → deleted (strict <)
        at(180, 0), // exactly 180 days ago → retained
        at(179),
        frozenNow.toISOString(),
      ],
    );
    const cleaned = await cleanupExpiredRegistrationEmailDeliveryAttempts(
      100,
      frozenNow,
    );
    assert.ok(cleaned.deleted >= 2);
    const leftover = await query<{ recipient_email: string }>(
      `SELECT recipient_email FROM registration_email_delivery_attempt
       WHERE recipient_email IN (
         'old@example.test', 'just-expired@example.test', 'boundary@example.test',
         'inside@example.test', 'new@example.test'
       )`,
    );
    const emails = new Set(leftover.rows.map((r) => r.recipient_email));
    assert.equal(emails.has("old@example.test"), false);
    assert.equal(emails.has("just-expired@example.test"), false);
    assert.equal(emails.has("boundary@example.test"), true);
    assert.equal(emails.has("inside@example.test"), true);
    assert.equal(emails.has("new@example.test"), true);

    const cleanedAgain = await cleanupExpiredRegistrationEmailDeliveryAttempts(
      100,
      frozenNow,
    );
    assert.equal(cleanedAgain.deleted, 0);

    const usersBefore = await query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM user_account`,
    );
    const challengesBefore = await query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM auth_challenge`,
    );
    await cleanupExpiredRegistrationEmailDeliveryAttempts(100, frozenNow);
    const usersAfter = await query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM user_account`,
    );
    const challengesAfter = await query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM auth_challenge`,
    );
    assert.equal(usersAfter.rows[0].c, usersBefore.rows[0].c);
    assert.equal(challengesAfter.rows[0].c, challengesBefore.rows[0].c);
  }

  // --- Registration start does not keep an account when the verification email is not sent ---
  {
    const registration = new RegistrationService(
      { assertRegistrationIdentifiersAvailable: async () => undefined } as never,
      {} as never,
      {} as never,
      otp,
    );
    const email = "regstart-delivery@example.test";
    try {
      await registration.start({
        category: "individual",
        individualOrigin: "non_iranian",
        email,
        termsAccepted: true,
        nationality: "Testland",
      });
      const kept = await query<{ c: string }>(
        `SELECT COUNT(*)::text AS c FROM registration_request WHERE email = $1`,
        [email],
      );
      assert.equal(kept.rows[0].c, "1");
    } catch (err) {
      assert.equal(isHttp(err, HttpStatus.SERVICE_UNAVAILABLE, "EMAIL_DELIVERY_FAILED"), true);
      const kept = await query<{ c: string }>(
        `SELECT COUNT(*)::text AS c FROM registration_request WHERE email = $1`,
        [email],
      );
      assert.equal(kept.rows[0].c, "0");
    }
  }

  // eslint-disable-next-line no-console
  console.log("identity-service otp-challenge.service (§5.2 persistence) tests passed");
  await closePool();
}

run().catch(async (err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  try {
    await closePool();
  } catch {
    /* ignore */
  }
  process.exit(1);
});
