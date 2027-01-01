/**
 * Persistence-backed OTP lifecycle tests (§5.2).
 * Requires DATABASE_URL (provided by CI postgres service).
 * Never prints OTP plaintext or full destination addresses.
 */
import { publishRegistrationTexts } from "../legal/legal-text.test-helper";
import { strict as assert } from "assert";
import { createServer, type Socket } from "net";
import { HttpException, HttpStatus } from "@nestjs/common";
import { query, withTransaction } from "../db";
import { recordRegistrationEmailDeliveryAttempt } from "../registration-email-delivery";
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

  // --- The mail server is slow: no check waits for it, and no connection is needed twice ---
  {
    const held = new Set<Socket>();
    const server = createServer((socket) => {
      held.add(socket);
      socket.on("error", () => undefined).on("close", () => held.delete(socket));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const kept = { host: process.env.SMTP_HOST, port: process.env.SMTP_PORT, settings: process.env.SMTP_SETTINGS_PATH };
    delete process.env.SMTP_SETTINGS_PATH;
    process.env.SMTP_HOST = "127.0.0.1";
    process.env.SMTP_PORT = String((server.address() as { port: number }).port);
    const connected = async (n: number) => {
      for (let i = 0; i < 200 && held.size < n; i += 1) await new Promise((r) => setTimeout(r, 25));
      assert.ok(held.size >= n, `${n} messages under way`);
    };
    const hangUp = () => {
      held.forEach((socket) => socket.destroy());
      held.clear();
    };
    const inTime = <T>(work: Promise<T>, what: string): Promise<T> => {
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} waited`)), 5_000); });
      return Promise.race([work, late]).finally(() => clearTimeout(timer));
    };
    const settled = (work: Promise<unknown>) => work.then(() => null, (err: unknown) => err);
    try {
      const { userAccountId } = await seedUserAccount("slowmail");
      const { challengeId } = await insertOpenChallengeFixture({
        purpose: SIGN_IN, userAccountId, plaintextCode: "777777", issuedAt: new Date(Date.now() - 61_000),
      });
      const scope = { purpose: SIGN_IN, userAccountId, deliveryAddress: "slowmail@example.test" };
      const issuing = otp.issueNewChallenge(scope, "test");
      await connected(1);
      await inTime(otp.verifyOpenChallenge({ challengeId, expectedPurpose: SIGN_IN, code: "777777" }), "the check");
      assert.ok(isHttp(await inTime(settled(otp.issueNewChallenge(scope, "test")), "the second request"), 429, "RATE_LIMITED"));
      hangUp();
      const issued = await inTime(issuing, "the first request");
      assert.equal(issued.delivered, false);
      assert.equal("recordDelivery" in issued, false);

      // A sign-in code sent again does not hold the lock either.
      await query(`UPDATE auth_challenge SET created_at = created_at - INTERVAL '61 seconds' WHERE user_account_id = $1`, [userAccountId]);
      const renewing = otp.resend(issued.challengeId, "test");
      await connected(1);
      const replaced = await inTime(settled(otp.verifyOpenChallenge({ challengeId: issued.challengeId, expectedPurpose: SIGN_IN, code: "000000" })), "the check of the replaced code");
      assert.ok(isHttp(replaced, 400, "VALIDATION"));
      hangUp();
      assert.equal((await inTime(renewing, "the code sent again")).delivered, false);

      // Registrations keep their transaction while they send. As many as the pool has connections finish, each with its record.
      const registration = new RegistrationService({ assertRegistrationIdentifiersAvailable: async () => undefined } as never, {} as never, {} as never, otp);
      const texts = await publishRegistrationTexts();
      const starts = Array.from({ length: 10 }, (_, i) => settled(registration.start({
        category: "individual", individualOrigin: "non_iranian", email: `slowstart${i}@example.test`, termsAccepted: true, nationality: "Testland", ...texts,
      })));
      await connected(10);
      hangUp();
      for (const outcome of await inTime(Promise.all(starts), "a registration")) assert.ok(isHttp(outcome, 503, "EMAIL_DELIVERY_FAILED"));
      const attempts = await query<{ status: string }>(`SELECT status FROM registration_email_delivery_attempt WHERE recipient_email LIKE 'slowstart%'`);
      assert.deepEqual(attempts.rows.map((r) => r.status), Array(10).fill("smtp_send_failed"));

      // Several starts for one address at the same moment: one sends, the others are refused while it does.
      let refusedStarts = 0;
      const sameTime = Array.from({ length: 4 }, () => settled(registration.start({
        category: "individual", individualOrigin: "non_iranian", email: "sametime@example.test", termsAccepted: true, nationality: "Testland", ...texts,
      })));
      await inTime(new Promise<void>((done) => {
        for (const start of sameTime) void start.then((err) => { if (isHttp(err, 429, "RATE_LIMITED") && ++refusedStarts === 3) done(); });
      }), "the refused starts");
      await connected(1);
      hangUp();
      assert.equal((await inTime(Promise.all(sameTime), "the start that sent")).filter((err) => isHttp(err, 503, "EMAIL_DELIVERY_FAILED")).length, 1);

      // A registration code that could not be sent again leaves the earlier one valid, and the failure is on record.
      const { registrationRequestId } = await seedRegistrationRequest("slowresend");
      const earlier = await insertOpenChallengeFixture({ purpose: PURPOSE, registrationRequestId, plaintextCode: "666666", issuedAt: new Date(Date.now() - 61_000) });
      const again = settled(otp.resend(earlier.challengeId));
      await connected(1);
      hangUp();
      assert.ok(isHttp(await inTime(again, "the registration code"), 503, "EMAIL_DELIVERY_FAILED"));
      assert.equal((await otp.loadById(earlier.challengeId))?.status, "open");
      const recorded = await query(`SELECT 1 FROM registration_email_delivery_attempt WHERE recipient_email = 'slowresend@example.test'`);
      assert.equal(recorded.rowCount, 1);

      // The time of a code starts when its turn comes, and a silent mail server is given up on.
      const { userAccountId: patient } = await seedUserAccount("silentmail");
      let released = 0;
      let unanswered: Promise<{ delivered: boolean; expiresAt: string }> | undefined;
      await withTransaction(async (client) => {
        await client.query(`SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`, [SIGN_IN, patient]);
        unanswered = otp.issueNewChallenge({ purpose: SIGN_IN, userAccountId: patient, deliveryAddress: "silentmail@example.test" }, "test");
        await new Promise((r) => setTimeout(r, 300));
        released = Date.now();
      });
      const given = await unanswered!;
      assert.equal(given.delivered, false);
      assert.ok(Date.now() - released < 15_000, "the silent mail server was given up on");
      assert.ok(Date.parse(given.expiresAt) - OTP_TTL_MS >= released, "the wait took nothing from the code");
    } finally {
      for (const [name, value] of [["SMTP_HOST", kept.host], ["SMTP_PORT", kept.port], ["SMTP_SETTINGS_PATH", kept.settings]] as const) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      hangUp();
      await new Promise((r) => server.close(r));
    }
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
        termsVersion: "1",
        privacyVersion: "1",
        legalLanguage: "en",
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

  // --- Registration codes are limited by mailbox, over all registration requests (§5.2) ---
  {
    // Sent before at `minutesAgo`, each for a request of its own.
    const sentBefore = async (email: string, count: number, minutesAgo: number) => {
      for (let i = 0; i < count; i += 1) {
        const { registrationRequestId } = await seedRegistrationRequest("limit");
        await query(`UPDATE registration_request SET email = $2 WHERE registration_request_id = $1`, [registrationRequestId, email]);
        await insertOpenChallengeFixture({ purpose: PURPOSE, registrationRequestId, plaintextCode: "555555", issuedAt: new Date(Date.now() - minutesAgo * 60_000) });
      }
    };
    /** Whether a new request for the address gets past the limits. Rolled back, so it does not count. */
    const allowed = async (email: string) => {
      const { registrationRequestId } = await seedRegistrationRequest("limit-new");
      await query(`UPDATE registration_request SET email = $2 WHERE registration_request_id = $1`, [registrationRequestId, email]);
      const done = new Error("rolled back");
      try {
        await withTransaction(async (client) => {
          await otp.insertChallengeInTransaction(client, { purpose: PURPOSE, registrationRequestId, deliveryAddress: email }, "test");
          throw done;
        });
      } catch (err) {
        if (err === done) return true;
        assert.ok(isHttp(err, 429, "RATE_LIMITED"), String(err));
      }
      return false;
    };
    await sentBefore("hour@example.test", 4, 5);
    assert.equal(await allowed("hour@example.test"), true);
    await sentBefore("Hour@Example.test", 1, 5);
    assert.equal(await allowed("hour@example.test"), false, "five in an hour, whatever the request");
    assert.equal(await allowed("hour+tag@example.test"), true, "another address of the mailbox has its own five");
    assert.equal(await allowed("other@example.test"), true);
    assert.equal(await allowed("hour@example.test.invalid"), true);

    await sentBefore("day@example.test", 10, 120);
    assert.equal(await allowed("day@example.test"), false, "ten in a day");
    await sentBefore("yesterday@example.test", 10, 25 * 60);
    assert.equal(await allowed("yesterday@example.test"), true);

    for (let i = 0; i < 5; i += 1) await sentBefore(`tags+${i}@example.test`, 4, 5);
    assert.equal(await allowed("tags+new@example.test"), false, "twenty in an hour for the mailbox");
    for (let i = 0; i < 5; i += 1) await sentBefore(`tagday+${i}@example.test`, 10, 120);
    assert.equal(await allowed("tagday@example.test"), false, "fifty in a day for the mailbox");

    // Every written form of a mailbox counts for the same one, and the stored address stays as it was typed.
    await sentBefore("d.o.t@gmail.com", 3, 5);
    await sentBefore("do.t@googlemail.com", 2, 5);
    assert.equal(await allowed("dot@gmail.com"), false);
    assert.equal(await allowed("dot@example.test"), true);
    await sentBefore("idn@b\u00fccher.test", 5, 5);
    assert.equal(await allowed("idn@xn--bcher-kva.test"), false);
    assert.equal((await query(`SELECT 1 FROM registration_request WHERE email = 'd.o.t@gmail.com'`)).rowCount, 3);
    {
      const { registrationRequestId } = await seedRegistrationRequest("limit-plain");
      const quoted = withTransaction((client) => otp.insertChallengeInTransaction(client, { purpose: PURPOSE, registrationRequestId, deliveryAddress: '"hour"@example.test' }, "test"));
      await assert.rejects(quoted, (err: unknown) => isHttp(err, 400, "VALIDATION"));
    }

    // Sending a code again counts for the mailbox too.
    for (let i = 0; i < 5; i += 1) await sentBefore(`again+${i}@example.test`, 4, 5);
    const { rows: [last] } = await query<{ challenge_id: string }>(
      `SELECT challenge_id FROM auth_challenge JOIN registration_request USING (registration_request_id) WHERE email = 'again+4@example.test' LIMIT 1`);
    await assert.rejects(otp.resend(last.challenge_id), (err: unknown) => isHttp(err, 429, "RATE_LIMITED"));
    assert.equal((await otp.loadById(last.challenge_id))?.status, "open");

    // An attempt that failed leaves no challenge and counts all the same; a message that was never handed over does not.
    const attempt = (recipientEmail: string, status: "smtp_send_failed" | "smtp_unconfigured" | "smtp_accepted") =>
      recordRegistrationEmailDeliveryAttempt({ challengeId: null, registrationRequestId: null, recipientEmail, status });
    await sentBefore("failed@example.test", 3, 5);
    for (const status of ["smtp_unconfigured", "smtp_unconfigured", "smtp_accepted", "smtp_send_failed"] as const) await attempt("failed@example.test", status);
    assert.equal(await allowed("failed@example.test"), true, "three sent and one failed; an accepted one is counted by its challenge");
    await attempt("Failed@example.test", "smtp_send_failed");
    assert.equal(await allowed("failed@example.test"), false, "three sent and two failed");

    // On Stage a code is sent again only while the mailbox is on the list and the test texts are in force.
    {
      await sentBefore("listed@example.test", 1, 5);
      const { rows: [open] } = await query<{ challenge_id: string }>(
        `SELECT challenge_id FROM auth_challenge JOIN registration_request USING (registration_request_id) WHERE email = 'listed@example.test'`);
      const before = { HAMSU_APP_ENV: process.env.HAMSU_APP_ENV, REGISTRATION_TEST_MAILBOXES: process.env.REGISTRATION_TEST_MAILBOXES };
      try {
        Object.assign(process.env, { HAMSU_APP_ENV: "stage", REGISTRATION_TEST_MAILBOXES: "somebody@example.test" });
        await assert.rejects(otp.resend(open.challenge_id), (err: unknown) => isHttp(err, 403, "REGISTRATION_TEST_ONLY"));
        process.env.REGISTRATION_TEST_MAILBOXES = "listed@example.test";
        await assert.rejects(otp.resend(open.challenge_id), (err: unknown) => isHttp(err, 503, "LEGAL_TEXT_NOT_PUBLISHED"), "no test texts are in force");
      } finally {
        for (const [key, value] of Object.entries(before)) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
      assert.equal((await otp.loadById(open.challenge_id))?.status, "open", "nothing was replaced or sent");
    }

    // While one message to the mailbox is being sent, the next request is refused at once.
    await withTransaction(async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('registration_mailbox'), hashtext('busy@example.test'))`);
      assert.equal(await allowed("busy+1@example.test"), false);
    });
    assert.equal(await allowed("busy+1@example.test"), true);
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
