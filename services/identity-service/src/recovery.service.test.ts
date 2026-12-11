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
