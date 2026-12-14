/**
 * Cross-connection evidence for transaction-scoped advisory lock.
 * Lock scope: one cleanup batch (one BEGIN…COMMIT), not the entire multi-batch tick.
 */
import assert from "assert";
import { getPool, query } from "./db";
import { cleanupExpiredRegistrationEmailDeliveryAttempts } from "./registration-email-delivery";
import { runRegistrationEmailDeliveryCleanupTick } from "./registration-email-delivery.schedule";

async function run() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL required");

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

  const frozenNow = new Date("2026-12-13T12:00:00.000Z");
  const expiredAt = new Date(frozenNow.getTime() - 200 * 24 * 60 * 60 * 1000);

  await query(
    `INSERT INTO registration_email_delivery_attempt (
       attempt_id, challenge_id, registration_request_id, recipient_email,
       status, error_code, error_detail, attempted_at
     )
     SELECT gen_random_uuid(), NULL, NULL, 'lock-' || g.i || '@example.test',
            'smtp_accepted', NULL, NULL, $1::timestamptz
     FROM generate_series(1, 80) AS g(i)`,
    [expiredAt.toISOString()],
  );

  const pool = getPool();
  const holder = await pool.connect();
  try {
    await holder.query("BEGIN");
    const got = await holder.query<{ ok: boolean }>(
      `SELECT pg_try_advisory_xact_lock(hashtext('registration_email_delivery_cleanup')) AS ok`,
    );
    assert.equal(got.rows[0].ok, true);

    // Second connection/session cannot obtain the same xact lock → cleanup deletes 0.
    const blocked = await cleanupExpiredRegistrationEmailDeliveryAttempts(500, frozenNow);
    assert.equal(blocked.deleted, 0);

    const mid = await query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM registration_email_delivery_attempt`,
    );
    assert.equal(Number(mid.rows[0].c), 80);

    await holder.query("ROLLBACK"); // releases xact lock
  } finally {
    holder.release();
  }

  const after = await cleanupExpiredRegistrationEmailDeliveryAttempts(500, frozenNow);
  assert.equal(after.deleted, 80);

  // Multi-batch tick: lock is per batch (documented). Cap evidence remains in schedule.test.
  await query(`DELETE FROM registration_email_delivery_attempt`);
  await query(
    `INSERT INTO registration_email_delivery_attempt (
       attempt_id, challenge_id, registration_request_id, recipient_email,
       status, error_code, error_detail, attempted_at
     )
     SELECT gen_random_uuid(), NULL, NULL, 'tick-' || g.i || '@example.test',
            'smtp_accepted', NULL, NULL, $1::timestamptz
     FROM generate_series(1, 1200) AS g(i)`,
    [expiredAt.toISOString()],
  );
  const tick = await runRegistrationEmailDeliveryCleanupTick(
    { intervalMs: 3_600_000, batchSize: 500, maxBatchesPerRun: 20 },
    frozenNow,
  );
  assert.equal(tick.deleted, 1200);
  assert.equal(tick.batches, 3);

  console.log("registration-email-delivery.lock.test.ts: ok", {
    lockScope: "per-batch-xact",
    multiReplica: "independent-timers-plus-per-batch-db-lock",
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
