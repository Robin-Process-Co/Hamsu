import assert from "assert";
import { randomUUID } from "crypto";
import { getPool, query } from "./db";
import { cleanupExpiredRegistrationEmailDeliveryAttempts } from "./registration-email-delivery";
import {
  resolveCleanupScheduleConfig,
  runRegistrationEmailDeliveryCleanupTick,
} from "./registration-email-delivery.schedule";

async function ensureTable() {
  await query(`
    CREATE TABLE IF NOT EXISTS registration_email_delivery_attempt (
      attempt_id UUID PRIMARY KEY,
      challenge_id UUID NULL,
      registration_request_id UUID NULL,
      recipient_email TEXT NOT NULL,
      status TEXT NOT NULL,
      error_code TEXT NULL,
      error_detail TEXT NULL,
      attempted_at TIMESTAMPTZ NOT NULL
    );
  `);
  await query(`DELETE FROM registration_email_delivery_attempt`);
}

async function run() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL required");

  const cfg = resolveCleanupScheduleConfig({
    REGISTRATION_EMAIL_DELIVERY_CLEANUP_INTERVAL_MS: "3600000",
    REGISTRATION_EMAIL_DELIVERY_CLEANUP_BATCH_SIZE: "500",
    REGISTRATION_EMAIL_DELIVERY_CLEANUP_MAX_BATCHES_PER_RUN: "20",
  } as NodeJS.ProcessEnv);
  assert.equal(cfg.intervalMs, 3_600_000);
  assert.equal(cfg.batchSize, 500);
  assert.equal(cfg.maxBatchesPerRun, 20);

  const capped = resolveCleanupScheduleConfig({
    REGISTRATION_EMAIL_DELIVERY_CLEANUP_MAX_BATCHES_PER_RUN: "999",
  } as NodeJS.ProcessEnv);
  assert.equal(capped.maxBatchesPerRun, 100);

  const low = resolveCleanupScheduleConfig({
    REGISTRATION_EMAIL_DELIVERY_CLEANUP_INTERVAL_MS: "1000",
  } as NodeJS.ProcessEnv);
  assert.equal(low.intervalMs, 3_600_000);

  await ensureTable();

  const frozenNow = new Date("2026-12-13T12:00:00.000Z");
  const msDay = 24 * 60 * 60 * 1000;
  const at = (daysAgo: number, extraMs = 0) =>
    new Date(frozenNow.getTime() - daysAgo * msDay + extraMs).toISOString();

  await query(
    `INSERT INTO registration_email_delivery_attempt (
       attempt_id, challenge_id, registration_request_id, recipient_email,
       status, error_code, error_detail, attempted_at
     ) VALUES
     (gen_random_uuid(), NULL, NULL, 'just-old@example.test', 'smtp_accepted', NULL, NULL, $1),
     (gen_random_uuid(), NULL, NULL, 'exact@example.test', 'smtp_accepted', NULL, NULL, $2),
     (gen_random_uuid(), NULL, NULL, 'just-new@example.test', 'smtp_accepted', NULL, NULL, $3)`,
    [at(180, -1), at(180, 0), at(180, 1)],
  );

  const boundary = await cleanupExpiredRegistrationEmailDeliveryAttempts(500, frozenNow);
  assert.equal(boundary.deleted, 1);
  const left = await query<{ recipient_email: string }>(
    `SELECT recipient_email FROM registration_email_delivery_attempt ORDER BY 1`,
  );
  assert.deepEqual(
    left.rows.map((r) => r.recipient_email).sort(),
    ["exact@example.test", "just-new@example.test"],
  );

  await query(`DELETE FROM registration_email_delivery_attempt`);
  const TOTAL = 1200;
  const expiredAt = at(200);
  await query(
    `INSERT INTO registration_email_delivery_attempt (
       attempt_id, challenge_id, registration_request_id, recipient_email,
       status, error_code, error_detail, attempted_at
     )
     SELECT gen_random_uuid(), NULL, NULL, 'e-' || g.i || '@example.test',
            'smtp_accepted', NULL, NULL, $1::timestamptz
     FROM generate_series(1, $2::int) AS g(i)`,
    [expiredAt, TOTAL],
  );
  await query(
    `INSERT INTO registration_email_delivery_attempt (
       attempt_id, challenge_id, registration_request_id, recipient_email,
       status, error_code, error_detail, attempted_at
     ) VALUES ($1,NULL,NULL,'keep@example.test','smtp_accepted',NULL,NULL,$2)`,
    [randomUUID(), at(10)],
  );

  const tick = await runRegistrationEmailDeliveryCleanupTick(
    { intervalMs: 3_600_000, batchSize: 500, maxBatchesPerRun: 20 },
    frozenNow,
  );
  assert.equal(tick.deleted, TOTAL);
  assert.equal(tick.batches, 3);
  assert.equal(tick.cutoff, frozenNow.toISOString());

  // Cap leaves remainder
  await query(`DELETE FROM registration_email_delivery_attempt`);
  await query(
    `INSERT INTO registration_email_delivery_attempt (
       attempt_id, challenge_id, registration_request_id, recipient_email,
       status, error_code, error_detail, attempted_at
     )
     SELECT gen_random_uuid(), NULL, NULL, 'cap-' || g.i || '@example.test',
            'smtp_accepted', NULL, NULL, $1::timestamptz
     FROM generate_series(1, 1200) AS g(i)`,
    [expiredAt],
  );
  const cappedRun = await runRegistrationEmailDeliveryCleanupTick(
    { intervalMs: 3_600_000, batchSize: 500, maxBatchesPerRun: 2 },
    frozenNow,
  );
  assert.equal(cappedRun.deleted, 1000);
  assert.equal(cappedRun.batches, 2);
  const rem = await query<{ c: string }>(
    `SELECT COUNT(*)::text AS c FROM registration_email_delivery_attempt`,
  );
  assert.equal(Number(rem.rows[0].c), 200);

  // Concurrent workers: only one holds the xact advisory lock for a batch.
  await query(`DELETE FROM registration_email_delivery_attempt`);
  await query(
    `INSERT INTO registration_email_delivery_attempt (
       attempt_id, challenge_id, registration_request_id, recipient_email,
       status, error_code, error_detail, attempted_at
     )
     SELECT gen_random_uuid(), NULL, NULL, 'lock-' || g.i || '@example.test',
            'smtp_accepted', NULL, NULL, $1::timestamptz
     FROM generate_series(1, 100) AS g(i)`,
    [expiredAt],
  );
  const [a, b] = await Promise.all([
    cleanupExpiredRegistrationEmailDeliveryAttempts(500, frozenNow),
    cleanupExpiredRegistrationEmailDeliveryAttempts(500, frozenNow),
  ]);
  assert.equal(a.deleted + b.deleted, 100);
  assert.ok(a.deleted === 100 || b.deleted === 100);
  assert.ok(a.deleted === 0 || b.deleted === 0);

  // Failed run releases lock (xact rollback) — subsequent run succeeds.
  await query(`DELETE FROM registration_email_delivery_attempt`);
  await query(
    `INSERT INTO registration_email_delivery_attempt (
       attempt_id, challenge_id, registration_request_id, recipient_email,
       status, error_code, error_detail, attempted_at
     ) VALUES (gen_random_uuid(), NULL, NULL, 'after-fail@example.test',
               'smtp_accepted', NULL, NULL, $1)`,
    [expiredAt],
  );
  // Force failure by using a broken batch size path: rename table briefly.
  await query(`ALTER TABLE registration_email_delivery_attempt RENAME TO registration_email_delivery_attempt_tmp`);
  let failed = false;
  try {
    await cleanupExpiredRegistrationEmailDeliveryAttempts(10, frozenNow);
  } catch {
    failed = true;
  }
  assert.equal(failed, true);
  await query(`ALTER TABLE registration_email_delivery_attempt_tmp RENAME TO registration_email_delivery_attempt`);
  const afterFail = await cleanupExpiredRegistrationEmailDeliveryAttempts(10, frozenNow);
  assert.equal(afterFail.deleted, 1);

  console.log("registration-email-delivery.schedule.test.ts: ok");
  await getPool().end();
}

run().catch(async (err) => {
  console.error(err);
  try {
    await getPool().end();
  } catch {
    /* ignore */
  }
  process.exit(1);
});
