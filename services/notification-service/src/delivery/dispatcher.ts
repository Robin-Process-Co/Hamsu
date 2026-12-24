import { randomUUID } from "crypto";
import { query, withTransaction } from "../infra/db";
import { openContact } from "../contacts/crypto";
import type { Providers, SendResult } from "./providers";

/** Decision D-094: five attempts including the first, within the record's 24-hour TTL. */
export const MAX_ATTEMPTS = 5;
/** Engineering default; the exact schedule is open operational configuration (notifications.md §7). */
const BACKOFF_SECONDS = [60, 300, 900, 3600];
/** A claim older than this belongs to a worker that stopped mid-send. */
const LEASE_SECONDS = 120;

type Claimed = {
  notification_id: string;
  channel: "sms" | "email";
  contact_id: string;
  subject: string | null;
  body: string;
  attempt_count: number;
};

/**
 * A send interrupted by a restart may have reached the provider, so it becomes `unknown`
 * and is not sent again (no blind resend, no failover).
 */
export async function settleAbandoned(): Promise<void> {
  await withTransaction(async (db) => {
    const stuck = await query<{ notification_id: string; attempt_count: number }>(
      `UPDATE notification_record
          SET status = 'unknown', failure_code = 'INTERRUPTED', claimed_at = NULL, updated_at = clock_timestamp()
        WHERE status = 'sending' AND claimed_at < clock_timestamp() - make_interval(secs => $1)
        RETURNING notification_id, attempt_count`,
      [LEASE_SECONDS], db,
    );
    for (const row of stuck) {
      await db.query(
        `INSERT INTO delivery_attempt (delivery_attempt_id, notification_id, attempt_no, outcome, error_code)
         VALUES ($1, $2, $3, 'unknown', 'INTERRUPTED') ON CONFLICT DO NOTHING`,
        [randomUUID(), row.notification_id, row.attempt_count],
      );
    }
  });
}

/**
 * Notification email stays off until its acceptance, whatever SMTP settings are present.
 * A channel that is off is not claimed: its records stay pending, use no attempt and expire
 * at their TTL. Records still within the TTL are sent once the switch is turned on.
 */
function openChannels(): Claimed["channel"][] {
  return process.env.NOTIFICATION_EMAIL_ENABLED === "true" ? ["sms", "email"] : ["sms"];
}

async function claimOne(): Promise<Claimed | undefined> {
  return withTransaction(async (db) => (await query<Claimed>(
    `UPDATE notification_record SET status = 'sending', claimed_at = clock_timestamp(),
            attempt_count = attempt_count + 1, updated_at = clock_timestamp()
      WHERE notification_id = (
        SELECT notification_id FROM notification_record
         WHERE status = 'pending' AND channel = ANY($1)
           AND next_attempt_at <= clock_timestamp() AND expires_at > clock_timestamp()
         ORDER BY next_attempt_at, created_at
         LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING notification_id, channel, contact_id, subject, body, attempt_count`,
    [openChannels()], db,
  ))[0]);
}

async function send(item: Claimed, providers: Providers): Promise<{ provider: string | null; result: SendResult; final?: string }> {
  const column = item.channel === "sms" ? "phone" : "email";
  const contact = (await query<{ active: boolean; cipher: string | null }>(
    `SELECT active, ${column}_cipher AS cipher FROM operational_contact WHERE contact_id = $1`,
    [item.contact_id],
  ))[0];
  const stop = (code: string) => ({ provider: null, result: { outcome: "unavailable", errorCode: code } as SendResult, final: code });
  if (!contact?.active || !contact.cipher) return stop("CONTACT_INACTIVE");
  let to: string;
  try {
    to = openContact(contact.cipher, `${item.contact_id}:${column}`);
  } catch {
    return { provider: null, result: { outcome: "unavailable", errorCode: "CONTACT_KEYS_UNAVAILABLE" } };
  }
  // International SMS is not activated: no provider document supports it yet.
  if (item.channel === "sms" && !to.startsWith("+98")) return stop("INTERNATIONAL_SMS_DISABLED");
  const provider = providers[item.channel];
  try {
    const result = await provider.send({ to, subject: item.subject, text: item.body, messageKey: item.notification_id });
    return { provider: provider.name, result };
  } catch {
    // An adapter that throws says nothing about whether the message left.
    return { provider: provider.name, result: { outcome: "unknown", errorCode: "ADAPTER_ERROR" } };
  }
}

async function record(item: Claimed, provider: string | null, result: SendResult, final?: string): Promise<void> {
  let status: string;
  if (result.outcome === "accepted" || result.outcome === "unknown") status = result.outcome;
  else status = final || item.attempt_count >= MAX_ATTEMPTS ? "failed" : "pending";
  const errorCode = result.outcome === "accepted" ? null : result.errorCode;
  const delay = BACKOFF_SECONDS[Math.min(item.attempt_count, BACKOFF_SECONDS.length) - 1];
  await withTransaction(async (db) => {
    // Only the claim's owner settles it: a settled-abandoned record is left as it is.
    const settled = await query(
      `UPDATE notification_record
          SET status = $2, failure_code = $3, claimed_at = NULL, updated_at = clock_timestamp(),
              next_attempt_at = clock_timestamp() + make_interval(secs => $4)
        WHERE notification_id = $1 AND status = 'sending' AND attempt_count = $5
        RETURNING notification_id`,
      [item.notification_id, status, errorCode, delay, item.attempt_count], db,
    );
    if (!settled.length) return;
    await db.query(
      `INSERT INTO delivery_attempt (delivery_attempt_id, notification_id, attempt_no, provider, provider_message_id, outcome, error_code)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [randomUUID(), item.notification_id, item.attempt_count, provider,
        result.outcome === "accepted" ? result.providerMessageId : null, result.outcome, errorCode],
    );
  });
}

/** One pass of the delivery worker. Several instances may run; a row is claimed by one. */
export async function dispatchDue(providers: Providers, limit = 20): Promise<number> {
  await settleAbandoned();
  await query(
    `UPDATE notification_record SET status = 'expired', failure_code = COALESCE(failure_code, 'TTL_EXPIRED'), updated_at = clock_timestamp()
      WHERE status = 'pending' AND expires_at <= clock_timestamp()`,
  );
  let handled = 0;
  while (handled < limit) {
    const item = await claimOne();
    if (!item) break;
    const { provider, result, final } = await send(item, providers);
    await record(item, provider, result, final);
    handled++;
  }
  return handled;
}
