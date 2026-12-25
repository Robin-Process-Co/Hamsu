import { latinDigits } from "./normalize";
/**
 * Proof that a team phone or mailbox receives messages (D-178): a one-time code sent to the
 * channel and entered in Admin. It is not the authentication OTP, shares nothing with it,
 * and sends only through channels that are already activated.
 *
 * `operatorId` must come from a verified operator token; the caller checks the permission.
 */
import { randomInt, randomUUID, timingSafeEqual } from "crypto";
import { query, withTransaction } from "../infra/db";
import { badRequest, conflict, notFound, unavailable } from "../infra/errors";
import { audit } from "../admin/audit";
import type { Providers, SendResult } from "../delivery/providers";
import { renderTemplate } from "../delivery/templates";
import { ContactKeysUnavailable, openContact, verificationCodeHash } from "./crypto";

/** Approved on 2026-12-25 for team-contact verification only (D-178). Delivery stays off. */
export const CODE = { digits: 6, ttlMinutes: 5, maxAttempts: 5, resendSeconds: 60, maxSendsPerHour: 5 } as const;

/** What one code is good for: who asked, which contact, which address, and why. */
const binding = (operatorId: string, contactId: string, channel: string, addressIndex: string) =>
  ["contact_verification", operatorId.toLowerCase(), contactId.toLowerCase(), channel, addressIndex];

export type VerificationChannel = "sms" | "email";

const column = (channel: VerificationChannel) => (channel === "sms" ? "phone" : "email");

function assertOpen(channel: VerificationChannel): void {
  if (process.env.CONTACT_VERIFICATION_ENABLED !== "true") {
    throw unavailable("VERIFICATION_DISABLED", "Contact verification is not activated");
  }
  if (channel !== "sms" && channel !== "email") throw badRequest("VALIDATION_FAILED", "channel must be sms or email");
  if (channel === "email" && process.env.NOTIFICATION_EMAIL_ENABLED !== "true") {
    throw unavailable("CHANNEL_DISABLED", "Email delivery is not activated");
  }
}

const keysDown = (err: unknown): never => {
  if (err instanceof ContactKeysUnavailable) throw unavailable("CONTACT_KEYS_UNAVAILABLE", "Contact data cannot be read now");
  throw err;
};

export async function requestVerification(
  operatorId: string, contactId: string, channel: VerificationChannel, providers: Providers,
): Promise<{ verificationId: string; outcome: SendResult["outcome"] }> {
  assertOpen(channel);
  const name = column(channel);
  const id = randomUUID();
  const code = String(randomInt(0, 10 ** CODE.digits)).padStart(CODE.digits, "0");
  let message: { subject: string | null; body: string };
  const to = await withTransaction(async (db) => {
    // Only a published text is sent, and an email needs a published subject too.
    const text = await renderTemplate(db, "contact.verification", channel, { code });
    if (!text || (channel === "email" && !text.subject)) {
      throw unavailable("VERIFICATION_TEXT_NOT_APPROVED", "The verification message is not published");
    }
    message = text;
    const contact = (await query<{ cipher: string | null; index: string | null; active: boolean }>(
      `SELECT ${name}_cipher AS cipher, ${name}_index AS index, active FROM operational_contact
        WHERE contact_id = $1 FOR UPDATE`, [contactId], db,
    ))[0];
    if (!contact?.active || !contact.cipher || !contact.index) throw notFound("The contact has no such active channel");
    // Parallel requests of one account or for one address take turns, so no limit is raced.
    for (const key of [`verify-account:${operatorId.toLowerCase()}`, `verify-destination:${contact.index}`]) {
      await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [key]);
    }
    // Counted over every challenge, replaced and failed ones included.
    const recent = (await query<{ by_account: number; to_address: number; too_soon: boolean }>(
      `SELECT COUNT(*) FILTER (WHERE requested_by = $1)::int AS by_account,
              COUNT(*) FILTER (WHERE address_index = $2)::int AS to_address,
              COALESCE(bool_or(address_index = $2 AND created_at > clock_timestamp() - make_interval(secs => $3)), FALSE) AS too_soon
         FROM contact_verification
        WHERE (requested_by = $1 OR address_index = $2) AND created_at > clock_timestamp() - interval '1 hour'`,
      [operatorId, contact.index, CODE.resendSeconds], db,
    ))[0];
    if (recent.too_soon || recent.by_account >= CODE.maxSendsPerHour || recent.to_address >= CODE.maxSendsPerHour) {
      throw conflict("VERIFICATION_RATE_LIMITED", "Wait before another code is sent");
    }
    const address = openContact(contact.cipher, `${contactId}:${name}`);
    if (channel === "sms" && !address.startsWith("+98")) {
      throw conflict("INTERNATIONAL_SMS_DISABLED", "International SMS is not activated");
    }
    await db.query(
      `INSERT INTO contact_verification (verification_id, contact_id, channel, address_index, code_hash, requested_by, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, clock_timestamp() + make_interval(mins => $7))`,
      [id, contactId, channel, contact.index, verificationCodeHash(id, binding(operatorId, contactId, channel, contact.index), code),
        operatorId, CODE.ttlMinutes],
    );
    await audit(db, operatorId, "contact.verification_request", "operational_contact", contactId, { channel });
    return address;
  }).catch(keysDown);

  let result: SendResult;
  try {
    result = await providers[channel].send({
      to, subject: channel === "email" ? message!.subject : null,
      text: message!.body,
      messageKey: id,
    });
  } catch {
    result = { outcome: "unknown", errorCode: "ADAPTER_ERROR" };
  }
  // A code that certainly never left cannot be entered; an unknown outcome may have arrived.
  await query(
    `UPDATE contact_verification SET send_outcome = $2,
            invalidated_at = CASE WHEN $3 THEN clock_timestamp() ELSE invalidated_at END
      WHERE verification_id = $1`,
    [id, result.outcome, result.outcome === "refused" || result.outcome === "unavailable"],
  );
  return { verificationId: id, outcome: result.outcome };
}

export async function confirmVerification(
  operatorId: string, contactId: string, verificationId: string, code: string,
): Promise<void> {
  code = latinDigits(code).trim();
  const outcome = await withTransaction(async (db) => {
    const row = (await query<{
      channel: VerificationChannel; code_hash: string; failed_attempts: number; address_index: string;
      requested_by: string; spent: boolean; expired: boolean;
    }>(
      // A newer code that may have arrived replaces this one; a failed send replaces nothing.
      `SELECT channel, code_hash, failed_attempts, address_index, requested_by,
              consumed_at IS NOT NULL OR invalidated_at IS NOT NULL OR EXISTS (
                SELECT 1 FROM contact_verification n
                 WHERE n.contact_id = v.contact_id AND n.channel = v.channel AND n.created_at > v.created_at
                   AND n.send_outcome IN ('accepted', 'unknown')) AS spent,
              expires_at <= clock_timestamp() AS expired
         FROM contact_verification v WHERE verification_id = $1 AND contact_id = $2 FOR UPDATE`,
      [verificationId, contactId], db,
    ))[0];
    // Another operator's challenge looks like none at all.
    if (!row || row.requested_by !== operatorId.toLowerCase()) throw notFound();
    const name = column(row.channel);
    const current = (await query<{ index: string | null }>(
      `SELECT ${name}_index AS index FROM operational_contact WHERE contact_id = $1 AND active FOR UPDATE`, [contactId], db,
    ))[0];
    let result: "verified" | "VERIFICATION_UNUSABLE" | "VERIFICATION_EXPIRED" | "VERIFICATION_CODE_WRONG";
    if (row.spent || row.failed_attempts >= CODE.maxAttempts || current?.index !== row.address_index) {
      result = "VERIFICATION_UNUSABLE";
    } else if (row.expired) {
      result = "VERIFICATION_EXPIRED";
    } else {
      const expected = Buffer.from(row.code_hash, "hex");
      const given = Buffer.from(verificationCodeHash(verificationId, binding(operatorId, contactId, row.channel, row.address_index), String(code)), "hex");
      result = timingSafeEqual(expected, given) ? "verified" : "VERIFICATION_CODE_WRONG";
    }
    if (result === "verified") {
      await db.query("UPDATE contact_verification SET consumed_at = clock_timestamp() WHERE verification_id = $1", [verificationId]);
      await db.query(
        `UPDATE operational_contact SET ${name}_verified_at = clock_timestamp(), row_version = row_version + 1,
                updated_at = clock_timestamp() WHERE contact_id = $1`, [contactId],
      );
    } else if (result === "VERIFICATION_CODE_WRONG") {
      await db.query("UPDATE contact_verification SET failed_attempts = failed_attempts + 1 WHERE verification_id = $1", [verificationId]);
    }
    await audit(db, operatorId, "contact.verification_attempt", "operational_contact", contactId, { channel: row.channel, result });
    return result;
  }).catch(keysDown);
  // Thrown after the commit, so a failed attempt stays counted.
  if (outcome !== "verified") throw conflict(outcome, "The contact was not verified");
}
