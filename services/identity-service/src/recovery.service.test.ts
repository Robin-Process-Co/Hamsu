/**
 * Password-reset link lifecycle (§7.2) on disposable DATABASE_URL.
 */
import "reflect-metadata";
import { strict as assert } from "assert";
import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import { PasswordRecoveryDto } from "./dto/auth.dto";
import { HttpException } from "@nestjs/common";
import { query } from "./db";
import { hashToken } from "./crypto";
import { RecoveryService, PURPOSE_PASSWORD_RESET_LINK, recoveryPublicOrigin } from "./recovery.service";
import { SessionService } from "./session.service";
import type { KeycloakService } from "./keycloak.service";
import {
  closePool,
  resetIdentitySchemaForTests,
  seedUserAccount,
} from "./otp/otp-test-harness";

const DEV_ORIGIN = "https://app.149-33-57-212.sslip.io";

function mailRecorder() {
  const links: string[] = [];
  let changed = 0;
  let deliverChanged = true;
  return {
    links,
    changedCount: () => changed,
    failChanged() {
      deliverChanged = false;
    },
    mail: {
      ready: () => true,
      sendResetLink: async (_to: string, resetUrl: string) => {
        links.push(resetUrl);
        return { delivered: true };
      },
      sendChanged: async () => {
        changed += 1;
        return { delivered: deliverChanged };
      },
    },
  };
}

/** Asks for a link and waits until it is sent, which the person who asks does not. */
async function ask(service: RecoveryService, email: string) {
  const answer = await service.requestPasswordReset(email);
  await service.settled();
  return answer;
}

async function run() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL required");
  }
  assert.throws(() => recoveryPublicOrigin({ PUBLIC_APP_URL: "http://localhost:3000" }));
  assert.throws(() => recoveryPublicOrigin({ PUBLIC_APP_URL: "http://app.149-33-57-212.sslip.io" }));
  assert.throws(() => recoveryPublicOrigin({ PUBLIC_APP_URL: "" }));
  assert.equal(recoveryPublicOrigin({ PUBLIC_APP_URL: DEV_ORIGIN }), DEV_ORIGIN);

  process.env.PUBLIC_APP_URL = DEV_ORIGIN;
  await resetIdentitySchemaForTests();
  const sessions = new SessionService();
  const recorded = mailRecorder();
  const recovery = new RecoveryService(sessions);
  recovery.mail = recorded.mail;

  const { userAccountId } = await seedUserAccount("resetuser");
  await query(
    `UPDATE user_account SET email = $1, email_verified_at = NOW(), password_set_at = NOW()
     WHERE user_account_id = $2`,
    ["resetuser@example.test", userAccountId],
  );

  const accepted = await ask(recovery, "resetuser@example.test");
  assert.equal(accepted.accepted, true);
  assert.equal(recorded.links.length, 1);
  assert.equal(recorded.links[0].startsWith(`${DEV_ORIGIN}/auth/recover/password/complete#token=`), true);
  assert.equal(recorded.links[0].includes("?token="), false);
  assert.equal(recorded.links[0].includes("localhost"), false);
  assert.equal(recorded.links[0].startsWith("http://"), false);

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
  assert.equal(recorded.changedCount(), 1);
  assert.equal("sessionId" in done, false);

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
  await ask(recovery, "helduser@example.test");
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
  await assert.rejects(
    () => recovery.completePasswordReset({ token: heldToken, password: "Valid3!x" }),
    (err: unknown) => err instanceof HttpException,
  );
  const heldAfter = await query<{
    status: string;
    reason: string | null;
    lifecycle: string;
    verified: Date | null;
  }>(
    `SELECT status, deactivation_reason AS reason, registration_lifecycle AS lifecycle,
            email_verified_at AS verified
     FROM user_account WHERE user_account_id = $1`,
    [held.userAccountId],
  );
  assert.equal(heldAfter.rows[0].status, "disabled");
  assert.equal(heldAfter.rows[0].reason, "password_replacement_required");
  assert.equal(heldAfter.rows[0].lifecycle, "active_restricted");
  assert.ok(heldAfter.rows[0].verified);
  const heldStillOpen = await query<{ c: number }>(
    `SELECT COUNT(*)::int AS c FROM auth_challenge
     WHERE user_account_id = $1 AND purpose = $2 AND status = 'open'`,
    [held.userAccountId, PURPOSE_PASSWORD_RESET_LINK],
  );
  assert.equal(heldStillOpen.rows[0].c, 1);

  const replaced: string[] = [];
  const keycloak = {
    isConfigured: () => true,
    replaceLoginPassword: async (subject: string) => {
      replaced.push(subject);
    },
  } as unknown as KeycloakService;
  const heldRecovery = new RecoveryService(sessions, keycloak);
  heldRecovery.mail = recorded.mail;
  await query(
    `UPDATE user_account SET keycloak_subject = $1 WHERE user_account_id = $2`,
    ["kc-subject-held", held.userAccountId],
  );
  await heldRecovery.completePasswordReset({ token: heldToken, password: "Valid3!x" });
  const heldCleared = await query<{ status: string; reason: string | null; lifecycle: string }>(
    `SELECT status, deactivation_reason AS reason, registration_lifecycle AS lifecycle
     FROM user_account WHERE user_account_id = $1`,
    [held.userAccountId],
  );
  assert.equal(heldCleared.rows[0].status, "active");
  assert.equal(heldCleared.rows[0].reason, null);
  assert.equal(heldCleared.rows[0].lifecycle, "active_restricted");
  assert.deepEqual(replaced, ["kc-subject-held"]);

  const other = await seedUserAccount("otherhold");
  await query(
    `UPDATE user_account
     SET email = $1, email_verified_at = NOW(), status = 'disabled', deactivation_reason = 'support_hold'
     WHERE user_account_id = $2`,
    ["otherhold@example.test", other.userAccountId],
  );
  await ask(recovery, "otherhold@example.test");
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

  const expired = await seedUserAccount("expiredreset");
  await query(
    `UPDATE user_account SET email = $1, email_verified_at = NOW() WHERE user_account_id = $2`,
    ["expiredreset@example.test", expired.userAccountId],
  );
  await ask(recovery, "expiredreset@example.test");
  const expiredRow = await query<{ challenge_id: string }>(
    `SELECT challenge_id FROM auth_challenge
     WHERE user_account_id = $1 AND purpose = $2 AND status = 'open'`,
    [expired.userAccountId, PURPOSE_PASSWORD_RESET_LINK],
  );
  const expiredToken = "expired-reset-token-value-32bytes!";
  await query(
    `UPDATE auth_challenge SET code_hash = $1, expires_at = NOW() - INTERVAL '1 minute' WHERE challenge_id = $2`,
    [hashToken(expiredToken), expiredRow.rows[0].challenge_id],
  );
  await assert.rejects(() =>
    recovery.completePasswordReset({ token: expiredToken, password: "Valid5!x" }),
  );
  const expiredStatus = await query<{ status: string }>(
    `SELECT status FROM auth_challenge WHERE challenge_id = $1`,
    [expiredRow.rows[0].challenge_id],
  );
  assert.equal(expiredStatus.rows[0].status, "expired");

  const replacedLink = await seedUserAccount("replacedlink");
  await query(
    `UPDATE user_account SET email = $1, email_verified_at = NOW() WHERE user_account_id = $2`,
    ["replacedlink@example.test", replacedLink.userAccountId],
  );
  await ask(recovery, "replacedlink@example.test");
  const firstLink = await query<{ challenge_id: string }>(
    `SELECT challenge_id FROM auth_challenge
     WHERE user_account_id = $1 AND purpose = $2 AND status = 'open'`,
    [replacedLink.userAccountId, PURPOSE_PASSWORD_RESET_LINK],
  );
  await query(
    `UPDATE auth_challenge SET created_at = NOW() - INTERVAL '2 minutes' WHERE challenge_id = $1`,
    [firstLink.rows[0].challenge_id],
  );
  await ask(recovery, "replacedlink@example.test");
  const firstStatus = await query<{ status: string }>(
    `SELECT status FROM auth_challenge WHERE challenge_id = $1`,
    [firstLink.rows[0].challenge_id],
  );
  assert.equal(firstStatus.rows[0].status, "superseded");

  // Requests at the same moment send one link.
  const atOnce = await seedUserAccount("atonce");
  await query(`UPDATE user_account SET email = 'atonce@example.test', email_verified_at = NOW() WHERE user_account_id = $1`, [atOnce.userAccountId]);
  const linksBefore = recorded.links.length;
  await Promise.all(Array.from({ length: 6 }, () => ask(recovery, "atonce@example.test")));
  assert.equal(recorded.links.length, linksBefore + 1);

  // An account keeps its recovery whatever form its address has; only registration asks for a plain one.
  const olderForm = await seedUserAccount("olderform");
  const olderAddress = '"older form"@example.test';
  await query(`UPDATE user_account SET email = $2, email_verified_at = NOW() WHERE user_account_id = $1`, [olderForm.userAccountId, olderAddress]);
  assert.deepEqual(validateSync(plainToInstance(PasswordRecoveryDto, { email: olderAddress })), []);
  const linksSoFar = recorded.links.length;
  await ask(recovery, olderAddress);
  assert.equal(recorded.links.length, linksSoFar + 1);

  const revokeUser = await seedUserAccount("revokefail");
  await query(
    `UPDATE user_account SET email = $1, email_verified_at = NOW() WHERE user_account_id = $2`,
    ["revokefail@example.test", revokeUser.userAccountId],
  );
  const beforeHash = await query<{ password_hash: string }>(
    `SELECT password_hash FROM user_account WHERE user_account_id = $1`,
    [revokeUser.userAccountId],
  );
  class RevokeFails extends SessionService {
    override async revokeAllForUser(): Promise<number> {
      throw new Error("revoke_failed");
    }
  }
  const revokeRecovery = new RecoveryService(new RevokeFails());
  revokeRecovery.mail = recorded.mail;
  await ask(revokeRecovery, "revokefail@example.test");
  const revokeChallenge = await query<{ challenge_id: string }>(
    `SELECT challenge_id FROM auth_challenge
     WHERE user_account_id = $1 AND purpose = $2 AND status = 'open'`,
    [revokeUser.userAccountId, PURPOSE_PASSWORD_RESET_LINK],
  );
  const revokeToken = "revoke-reset-token-value-32bytes!";
  await query(`UPDATE auth_challenge SET code_hash = $1 WHERE challenge_id = $2`, [
    hashToken(revokeToken),
    revokeChallenge.rows[0].challenge_id,
  ]);
  await sessions.createSession(revokeUser.userAccountId, null);
  await assert.rejects(() =>
    revokeRecovery.completePasswordReset({ token: revokeToken, password: "Valid6!x" }),
  );
  const afterFailedRevoke = await query<{ password_hash: string; open_sessions: number; open_links: number }>(
    `SELECT u.password_hash,
            (SELECT COUNT(*)::int FROM auth_session s
              WHERE s.user_account_id = u.user_account_id AND s.revoked_at IS NULL) AS open_sessions,
            (SELECT COUNT(*)::int FROM auth_challenge c
              WHERE c.user_account_id = u.user_account_id AND c.purpose = $2 AND c.status = 'open') AS open_links
     FROM user_account u WHERE u.user_account_id = $1`,
    [revokeUser.userAccountId, PURPOSE_PASSWORD_RESET_LINK],
  );
  assert.equal(afterFailedRevoke.rows[0].password_hash, beforeHash.rows[0].password_hash);
  assert.equal(afterFailedRevoke.rows[0].open_sessions, 1);
  assert.equal(afterFailedRevoke.rows[0].open_links, 1);

  const offline = await seedUserAccount("kcoffline");
  await query(
    `UPDATE user_account
     SET email = $1, email_verified_at = NOW(), status = 'disabled',
         deactivation_reason = 'password_replacement_required', registration_lifecycle = 'active_restricted',
         keycloak_subject = 'kc-offline'
     WHERE user_account_id = $2`,
    ["kcoffline@example.test", offline.userAccountId],
  );
  const offlineKeycloak = {
    isConfigured: () => false,
    replaceLoginPassword: async () => {
      throw new Error("must_not_run");
    },
  } as unknown as KeycloakService;
  const offlineRecovery = new RecoveryService(sessions, offlineKeycloak);
  offlineRecovery.mail = recorded.mail;
  await ask(offlineRecovery, "kcoffline@example.test");
  const offlineChallenge = await query<{ challenge_id: string }>(
    `SELECT challenge_id FROM auth_challenge
     WHERE user_account_id = $1 AND purpose = $2 AND status = 'open'`,
    [offline.userAccountId, PURPOSE_PASSWORD_RESET_LINK],
  );
  const offlineToken = "offline-reset-token-value-32bytes";
  await query(`UPDATE auth_challenge SET code_hash = $1 WHERE challenge_id = $2`, [
    hashToken(offlineToken),
    offlineChallenge.rows[0].challenge_id,
  ]);
  await assert.rejects(() =>
    offlineRecovery.completePasswordReset({ token: offlineToken, password: "Valid7!x" }),
  );
  const offlineAfter = await query<{ status: string; reason: string | null }>(
    `SELECT status, deactivation_reason AS reason FROM user_account WHERE user_account_id = $1`,
    [offline.userAccountId],
  );
  assert.equal(offlineAfter.rows[0].status, "disabled");
  assert.equal(offlineAfter.rows[0].reason, "password_replacement_required");

  const undeliveredUser = await seedUserAccount("undeliveredreset");
  await query(
    `UPDATE user_account SET email = $1, email_verified_at = NOW() WHERE user_account_id = $2`,
    ["undelivered@example.test", undeliveredUser.userAccountId],
  );
  const undelivered = new RecoveryService(sessions);
  let release = () => {};
  const silent = new Promise<void>((done) => { release = done; });
  undelivered.mail = {
    ready: () => true,
    sendResetLink: async () => { await silent; return { delivered: false }; },
    sendChanged: async () => ({ delivered: true }),
  };
  // The answer is the same with and without an account, and waits for no mail server.
  assert.deepEqual(await undelivered.requestPasswordReset("undelivered@example.test"), await undelivered.requestPasswordReset("nobody@example.test"));
  release();
  await undelivered.settled();
  // An error while sending reaches nobody who asked.
  undelivered.mail = { ...undelivered.mail, sendResetLink: async () => { throw new Error("no answer"); } };
  await query(`UPDATE auth_challenge SET created_at = NOW() - INTERVAL '2 minutes' WHERE user_account_id = $1`, [undeliveredUser.userAccountId]);
  assert.deepEqual(await ask(undelivered, "undelivered@example.test"), { accepted: true });
  // Without a mail server both are told that it is not available.
  undelivered.mail = { ...undelivered.mail, ready: () => false };
  for (const email of ["undelivered@example.test", "nobody@example.test"]) {
    await assert.rejects(undelivered.requestPasswordReset(email), (err: unknown) => err instanceof HttpException && err.getStatus() === 503);
  }
  const undeliveredRows = await query<{ status: string }>(
    `SELECT status FROM auth_challenge WHERE user_account_id = $1 AND purpose = $2`,
    [undeliveredUser.userAccountId, PURPOSE_PASSWORD_RESET_LINK],
  );
  assert.deepEqual(undeliveredRows.rows.map((row) => row.status), ["superseded", "superseded"]);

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
