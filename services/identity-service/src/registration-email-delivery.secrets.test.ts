/**
 * D-133 sensitive-data exclusions for delivery monitoring outputs.
 * Uses distinctive canary strings — assert absence, do not print canaries in CI summaries beyond codes.
 */
import assert from "assert";
import { randomUUID } from "crypto";
import { getPool, query } from "./db";
import {
  recordRegistrationEmailDeliveryAttempt,
  sanitizeSmtpFailure,
} from "./registration-email-delivery";

const CANARY_OTP = "CANARY_OTP_918273";
const CANARY_TOKEN = "CANARY_TOKEN_aabbccddeeff";
const CANARY_PASSWORD = "CANARY_SMTP_PASSWORD_zz99";
const CANARY_BODY = "CANARY_EMAIL_BODY_do_not_store";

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

  const nested = {
    code: "EAUTH",
    responseCode: 535,
    message: `auth failed password=${CANARY_PASSWORD} token=${CANARY_TOKEN} otp=${CANARY_OTP} body=${CANARY_BODY}`,
    response: `535 5.7.8 Error: authentication failed: ${CANARY_PASSWORD}`,
  };
  const sanitized = sanitizeSmtpFailure(nested);
  assert.equal(sanitized.errorCode, "smtp_auth_failed");
  const sanitizedJson = JSON.stringify(sanitized);
  assert.equal(sanitizedJson.includes(CANARY_PASSWORD), false);
  assert.equal(sanitizedJson.includes(CANARY_TOKEN), false);
  assert.equal(sanitizedJson.includes(CANARY_OTP), false);
  assert.equal(sanitizedJson.includes(CANARY_BODY), false);

  await recordRegistrationEmailDeliveryAttempt({
    challengeId: randomUUID(),
    registrationRequestId: null,
    recipientEmail: "canary-recipient@example.test",
    status: "smtp_send_failed",
    errorCode: sanitized.errorCode,
    errorDetail: sanitized.errorDetail,
    attemptedAt: new Date(),
  });

  // Even if a caller wrongly passes raw detail, clipSafeDetail must not invent persistence of secrets
  // when sanitize was used — additionally verify DB row shape.
  const { rows } = await query<{
    recipient_email: string;
    status: string;
    error_code: string | null;
    error_detail: string | null;
  }>(`SELECT recipient_email, status, error_code, error_detail FROM registration_email_delivery_attempt`);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].recipient_email, "canary-recipient@example.test");
  assert.equal(rows[0].status, "smtp_send_failed");
  assert.equal(rows[0].error_code, "smtp_auth_failed");
  assert.equal(rows[0].error_detail, "SMTP authentication failed");
  const dbJson = JSON.stringify(rows[0]);
  assert.equal(dbJson.includes(CANARY_PASSWORD), false);
  assert.equal(dbJson.includes(CANARY_TOKEN), false);
  assert.equal(dbJson.includes(CANARY_OTP), false);
  assert.equal(dbJson.includes(CANARY_BODY), false);

  // Persistence failure isolation: recording must not throw; logs must omit canaries.
  const chunks: string[] = [];
  const origLog = console.log;
  const origErr = console.error;
  console.log = (...args: unknown[]) => {
    chunks.push(args.map(String).join(" "));
  };
  console.error = (...args: unknown[]) => {
    chunks.push(args.map(String).join(" "));
  };
  try {
    await query(
      `ALTER TABLE registration_email_delivery_attempt RENAME TO registration_email_delivery_attempt_gone`,
    );
    await recordRegistrationEmailDeliveryAttempt({
      challengeId: null,
      registrationRequestId: null,
      recipientEmail: "orphan@example.test",
      status: "smtp_send_failed",
      errorCode: sanitized.errorCode,
      errorDetail: sanitized.errorDetail,
    });
    await query(
      `ALTER TABLE registration_email_delivery_attempt_gone RENAME TO registration_email_delivery_attempt`,
    );
  } finally {
    console.log = origLog;
    console.error = origErr;
  }
  const logBlob = chunks.join("\n");
  assert.equal(logBlob.includes(CANARY_PASSWORD), false);
  assert.equal(logBlob.includes(CANARY_TOKEN), false);
  assert.equal(logBlob.includes(CANARY_OTP), false);
  assert.equal(logBlob.includes(CANARY_BODY), false);
  assert.ok(logBlob.includes("registration_email_delivery_record_failed"));

  // Successful acceptance path also stores no canaries.
  await recordRegistrationEmailDeliveryAttempt({
    challengeId: null,
    registrationRequestId: null,
    recipientEmail: "ok-recipient@example.test",
    status: "smtp_accepted",
  });
  const { rows: okRows } = await query(
    `SELECT * FROM registration_email_delivery_attempt WHERE recipient_email='ok-recipient@example.test'`,
  );
  assert.equal(okRows.length, 1);
  assert.equal(JSON.stringify(okRows).includes(CANARY_PASSWORD), false);

  console.log("registration-email-delivery.secrets.test.ts: ok");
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
