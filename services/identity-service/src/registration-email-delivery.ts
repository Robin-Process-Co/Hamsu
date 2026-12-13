import { randomUUID } from "crypto";
import { logInfo } from "@hamsu/shared";
import { getPool, query } from "./db";

/** Sending-mechanism outcomes only — not inbox-confirmed and not email-verified (D-133). */
export type RegistrationEmailDeliveryStatus =
  | "smtp_accepted"
  | "smtp_unconfigured"
  | "smtp_send_failed";

export type SanitizedDeliveryError = {
  errorCode: string;
  errorDetail: string;
};

const SAFE_DETAIL_MAX = 200;

type TransportErrShape = {
  code?: string;
  responseCode?: number;
  command?: string;
};

/**
 * Map transport failures to controlled codes/descriptions.
 * Prefer nodemailer/system error codes and SMTP response codes — never persist
 * raw exception messages (may contain credentials or secrets).
 */
export function sanitizeSmtpFailure(err: unknown): SanitizedDeliveryError {
  const shape = (err && typeof err === "object" ? err : {}) as TransportErrShape;
  const sysCode = String(shape.code || "").toUpperCase();
  const responseCode = Number(shape.responseCode);

  if (
    sysCode === "EAUTH" ||
    responseCode === 535 ||
    responseCode === 534 ||
    responseCode === 530
  ) {
    return {
      errorCode: "smtp_auth_failed",
      errorDetail: "SMTP authentication failed",
    };
  }
  if (
    sysCode === "ECONNECTION" ||
    sysCode === "ECONNREFUSED" ||
    sysCode === "ENOTFOUND" ||
    sysCode === "ETIMEDOUT" ||
    sysCode === "ESOCKET" ||
    sysCode === "ECONNRESET"
  ) {
    return {
      errorCode: "smtp_connection_failed",
      errorDetail: "SMTP connection failed",
    };
  }
  if (
    responseCode === 550 ||
    responseCode === 551 ||
    responseCode === 552 ||
    responseCode === 553 ||
    responseCode === 554
  ) {
    return {
      errorCode: "smtp_rejected",
      errorDetail: "SMTP server rejected the message",
    };
  }
  return {
    errorCode: "smtp_send_failed",
    errorDetail: "SMTP send failed",
  };
}

function clipSafeDetail(detail: string): string {
  const cleaned = detail.replace(/[\r\n\t]+/g, " ").trim();
  if (cleaned.length <= SAFE_DETAIL_MAX) return cleaned;
  return `${cleaned.slice(0, SAFE_DETAIL_MAX)}…`;
}

/**
 * Persist one registration verification-email send attempt.
 * Failures to record are logged and must not fail the registration/OTP flow.
 */
export async function recordRegistrationEmailDeliveryAttempt(input: {
  challengeId: string | null;
  registrationRequestId: string | null;
  recipientEmail: string;
  status: RegistrationEmailDeliveryStatus;
  errorCode?: string | null;
  errorDetail?: string | null;
  attemptedAt?: Date;
}): Promise<void> {
  try {
    await query(
      `INSERT INTO registration_email_delivery_attempt (
         attempt_id, challenge_id, registration_request_id, recipient_email,
         status, error_code, error_detail, attempted_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        randomUUID(),
        input.challengeId,
        input.registrationRequestId,
        input.recipientEmail,
        input.status,
        input.errorCode ?? null,
        input.errorDetail ? clipSafeDetail(input.errorDetail) : null,
        (input.attemptedAt ?? new Date()).toISOString(),
      ],
    );
  } catch (err) {
    logInfo("identity-service", "registration_email_delivery_record_failed", {
      status: input.status,
      errorCode: input.errorCode ?? null,
      reason: err instanceof Error ? err.message.slice(0, 120) : "unknown",
    });
  }
}

export const REGISTRATION_EMAIL_DELIVERY_RETENTION_DAYS = 180;

/**
 * Bounded, repeat-safe deletion of expired delivery-report rows (D-133).
 * Transactional advisory lock prevents concurrent overlapping cleanups.
 */
export async function cleanupExpiredRegistrationEmailDeliveryAttempts(
  batchSize = 500,
  /** Test-only frozen clock; production callers omit this and use database NOW(). */
  now?: Date,
): Promise<{ deleted: number }> {
  const size = Math.max(1, Math.min(batchSize, 2000));
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const lock = await client.query<{ ok: boolean }>(
      `SELECT pg_try_advisory_xact_lock(hashtext('registration_email_delivery_cleanup')) AS ok`,
    );
    if (!lock.rows[0]?.ok) {
      await client.query("COMMIT");
      return { deleted: 0 };
    }
    // Strict <: rows with attempted_at exactly equal to (now - 180 days) are retained.
    const result = await client.query(
      `WITH doomed AS (
         SELECT attempt_id
         FROM registration_email_delivery_attempt
         WHERE attempted_at < COALESCE($3::timestamptz, NOW())
           - ($1::text || ' days')::interval
         ORDER BY attempted_at ASC
         LIMIT $2
         FOR UPDATE SKIP LOCKED
       )
       DELETE FROM registration_email_delivery_attempt a
       USING doomed d
       WHERE a.attempt_id = d.attempt_id`,
      [
        String(REGISTRATION_EMAIL_DELIVERY_RETENTION_DAYS),
        size,
        now ? now.toISOString() : null,
      ],
    );
    await client.query("COMMIT");
    return { deleted: result.rowCount ?? 0 };
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      /* ignore */
    }
    throw err;
  } finally {
    client.release();
  }
}
