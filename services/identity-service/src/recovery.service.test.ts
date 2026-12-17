/**
 * Password-reset link lifecycle (§7.2) on disposable DATABASE_URL.
 */
import { strict as assert } from "assert";
import { HttpException } from "@nestjs/common";
import { query } from "./db";
import { hashToken } from "./crypto";
import { RecoveryService, PURPOSE_PASSWORD_RESET_LINK } from "./recovery.service";
import { SessionService } from "./session.service";
import {
  closePool,
  resetIdentitySchemaForTests,
  seedUserAccount,
} from "./otp/otp-test-harness";

async function run() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL required");
  }
  await resetIdentitySchemaForTests();
  const sessions = new SessionService();
  const recovery = new RecoveryService(sessions);

  const { userAccountId } = await seedUserAccount("resetuser");
  await query(
    `UPDATE user_account SET email = $1, email_verified_at = NOW(), password_set_at = NOW()
     WHERE user_account_id = $2`,
    ["resetuser@example.test", userAccountId],
  );

  const accepted = await recovery.requestPasswordReset("resetuser@example.test");
  assert.equal(accepted.accepted, true);

  const { rows } = await query<{ challenge_id: string; code_hash: string }>(
    `SELECT challenge_id, code_hash FROM auth_challenge
     WHERE user_account_id = $1 AND purpose = $2 AND status = 'open'`,
    [userAccountId, PURPOSE_PASSWORD_RESET_LINK],
  );
  assert.equal(rows.length, 1);

  // Unknown token fails
  await assert.rejects(
    () => recovery.completePasswordReset({ token: "not-a-real-token-value", password: "Valid1!x" }),
    (err: unknown) => err instanceof HttpException,
  );

  // Reconstruct is impossible without plaintext — issue a controlled token via SQL replace
  const known = "test-reset-token-value-32bytes-min!!";
  await query(`UPDATE auth_challenge SET code_hash = $1 WHERE challenge_id = $2`, [
    hashToken(known),
    rows[0].challenge_id,
  ]);

  await sessions.createSession(userAccountId, null);
  const done = await recovery.completePasswordReset({
    token: known,
    password: "Valid1!x",
  });
  assert.equal(done.passwordUpdated, true);

  const sessionsLeft = await query<{ c: number }>(
    `SELECT COUNT(*)::int AS c FROM auth_session WHERE user_account_id = $1 AND revoked_at IS NULL`,
    [userAccountId],
  );
  assert.equal(sessionsLeft.rows[0].c, 0);

  // Replay rejected
  await assert.rejects(
    () => recovery.completePasswordReset({ token: known, password: "Valid2!x" }),
    (err: unknown) => err instanceof HttpException,
  );

  const held = await seedUserAccount("helduser");
  await query(
    `UPDATE user_account
     SET email = $1, email_verified_at = NOW(), status = 'disabled',
         deactivation_reason = 'password_replacement_required', registration_lifecycle = 'active_restricted'
     WHERE user_account_id = $2`,
    ["helduser@example.test", held.userAccountId],
  );
  await recovery.requestPasswordReset("helduser@example.test");
  const heldChallenge = await query<{ challenge_id: string }>(
    `SELECT challenge_id FROM auth_challenge
     WHERE user_account_id = $1 AND purpose = $2 AND status = 'open'`,
    [held.userAccountId, PURPOSE_PASSWORD_RESET_LINK],
  );
  const heldToken = "held-reset-token-value-32bytes-min!";
  await query(`UPDATE auth_challenge SET code_hash = $1 WHERE challenge_id = $2`, [
    hashToken(heldToken),
    heldChallenge.rows[0].challenge_id,
  ]);
  await recovery.completePasswordReset({ token: heldToken, password: "Valid3!x" });
  const heldAfter = await query<{ status: string; reason: string | null; lifecycle: string }>(
    `SELECT status, deactivation_reason AS reason, registration_lifecycle AS lifecycle
     FROM user_account WHERE user_account_id = $1`,
    [held.userAccountId],
  );
  assert.equal(heldAfter.rows[0].status, "active");
  assert.equal(heldAfter.rows[0].reason, null);
  assert.equal(heldAfter.rows[0].lifecycle, "active_restricted");

  const other = await seedUserAccount("otherhold");
  await query(
    `UPDATE user_account
     SET email = $1, email_verified_at = NOW(), status = 'disabled', deactivation_reason = 'support_hold'
     WHERE user_account_id = $2`,
    ["otherhold@example.test", other.userAccountId],
  );
  await recovery.requestPasswordReset("otherhold@example.test");
  const otherChallenge = await query<{ challenge_id: string }>(
    `SELECT challenge_id FROM auth_challenge
     WHERE user_account_id = $1 AND purpose = $2 AND status = 'open'`,
    [other.userAccountId, PURPOSE_PASSWORD_RESET_LINK],
  );
  const otherToken = "other-reset-token-value-32bytes-min";
  await query(`UPDATE auth_challenge SET code_hash = $1 WHERE challenge_id = $2`, [
    hashToken(otherToken),
    otherChallenge.rows[0].challenge_id,
  ]);
  await recovery.completePasswordReset({ token: otherToken, password: "Valid4!x" });
  const otherAfter = await query<{ status: string; reason: string | null }>(
    `SELECT status, deactivation_reason AS reason FROM user_account WHERE user_account_id = $1`,
    [other.userAccountId],
  );
  assert.equal(otherAfter.rows[0].status, "disabled");
  assert.equal(otherAfter.rows[0].reason, "support_hold");

  // eslint-disable-next-line no-console
  console.log("identity-service recovery.service (§7.2) tests passed");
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
