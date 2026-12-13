/**
 * D-133 cleanup backlog: more than one batch of expired rows.
 * Requires DATABASE_URL with registration_email_delivery_attempt present
 * (run after schema bootstrap / otp harness).
 */
import assert from "assert";
import { randomUUID } from "crypto";
import { getPool, query } from "./db";
import { cleanupExpiredRegistrationEmailDeliveryAttempts } from "./registration-email-delivery";

async function run() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL required");
  }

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

  // Preserve unrelated sentinel if user_account exists
  let usersBefore: string | null = null;
  try {
    const u = await query<{ c: string }>(`SELECT COUNT(*)::text AS c FROM user_account`);
    usersBefore = u.rows[0].c;
  } catch {
    usersBefore = null;
  }

  const frozenNow = new Date("2026-12-13T12:00:00.000Z");
  const expiredAt = new Date(frozenNow.getTime() - 200 * 24 * 60 * 60 * 1000);
  const keepAt = new Date(frozenNow.getTime() - 10 * 24 * 60 * 60 * 1000);

  const TOTAL_EXPIRED = 1200;
  const BATCH = 500;

  await query(
    `INSERT INTO registration_email_delivery_attempt (
       attempt_id, challenge_id, registration_request_id, recipient_email,
       status, error_code, error_detail, attempted_at
     )
     SELECT gen_random_uuid(), NULL, NULL,
            'expired-' || g.i::text || '@example.test',
            'smtp_accepted', NULL, NULL, $1::timestamptz
     FROM generate_series(1, $2::int) AS g(i)`,
    [expiredAt.toISOString(), TOTAL_EXPIRED],
  );
  await query(
    `INSERT INTO registration_email_delivery_attempt (
       attempt_id, challenge_id, registration_request_id, recipient_email,
       status, error_code, error_detail, attempted_at
     ) VALUES ($1,NULL,NULL,'keep@example.test','smtp_accepted',NULL,NULL,$2)`,
    [randomUUID(), keepAt.toISOString()],
  );

  // One batch per call (scheduler may loop)
  const first = await cleanupExpiredRegistrationEmailDeliveryAttempts(BATCH, frozenNow);
  assert.equal(first.deleted, BATCH);

  const mid = await query<{ c: string }>(
    `SELECT COUNT(*)::text AS c FROM registration_email_delivery_attempt
     WHERE recipient_email LIKE 'expired-%'`,
  );
  assert.equal(Number(mid.rows[0].c), TOTAL_EXPIRED - BATCH);

  // Drain like the scheduler (max 20 batches)
  let remainingDeleted = 0;
  let batches = 1;
  for (let i = 0; i < 19; i += 1) {
    const r = await cleanupExpiredRegistrationEmailDeliveryAttempts(BATCH, frozenNow);
    remainingDeleted += r.deleted;
    batches += 1;
    if (r.deleted < BATCH) break;
  }
  assert.equal(first.deleted + remainingDeleted, TOTAL_EXPIRED);
  assert.ok(batches >= 3);

  const leftover = await query<{ recipient_email: string }>(
    `SELECT recipient_email FROM registration_email_delivery_attempt`,
  );
  assert.equal(leftover.rows.length, 1);
  assert.equal(leftover.rows[0].recipient_email, "keep@example.test");

  const empty = await cleanupExpiredRegistrationEmailDeliveryAttempts(BATCH, frozenNow);
  assert.equal(empty.deleted, 0);

  if (usersBefore != null) {
    const u = await query<{ c: string }>(`SELECT COUNT(*)::text AS c FROM user_account`);
    assert.equal(u.rows[0].c, usersBefore);
  }

  console.log("registration-email-delivery.backlog.test.ts: ok", {
    totalExpired: TOTAL_EXPIRED,
    batch: BATCH,
    drainBatches: batches,
  });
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
