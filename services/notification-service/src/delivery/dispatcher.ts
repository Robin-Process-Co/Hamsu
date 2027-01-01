import { randomUUID } from "crypto";
import { query, withTransaction } from "../infra/db";
import { openContact } from "../contacts/crypto";
import { cancelObsoleteAlerts, RECOVERY_EVENTS } from "../alerts/incidents";
import { httpAccountContactPort, type AccountAddress, type AccountContactPort } from "../market/recipients";
import { secondMayTry, type Providers, type SendResult } from "./providers";

/** Decision D-094: five attempts including the first, within the record's 24-hour TTL. */
export const MAX_ATTEMPTS = 5;
/** Engineering default; the exact schedule is open operational configuration (notifications.md §7). */
const BACKOFF_SECONDS = [60, 300, 900, 3600];
/** A claim older than this belongs to a worker that stopped mid-send. */
const LEASE_SECONDS = 120;

type Claimed = {
  notification_id: string;
  channel: "sms" | "email";
  contact_id: string | null;
  recipient_account_id: string | null;
  recipient_party_id: string | null;
  subject: string | null;
  body: string;
  attempt_count: number;
  event_type: string;
  template_key: string;
  route_event_type: string | null;
  incident_id: string | null;
  locale: string;
  template_version: number;
  failover_to: string | null;
  dedupe_key: string;
  asks: string[] | null;
};

/**
 * A send interrupted by a restart may have reached the provider, so it becomes `unknown`
 * and is not sent again (no blind resend, and no failover: the outcome is unknown).
 */
export async function settleAbandoned(): Promise<void> {
  await withTransaction(async (db) => {
    const stuck = await query<{ notification_id: string; attempt_count: number; claimed_provider: string | null }>(
      `UPDATE notification_record
          SET status = 'unknown', failure_code = 'INTERRUPTED', claimed_at = NULL, updated_at = clock_timestamp()
        WHERE status = 'sending' AND claimed_at < clock_timestamp() - make_interval(secs => $1)
        RETURNING notification_id, attempt_count, claimed_provider`,
      [LEASE_SECONDS], db,
    );
    for (const row of stuck) {
      await db.query(
        `INSERT INTO delivery_attempt (delivery_attempt_id, notification_id, attempt_no, provider, outcome, error_code)
         VALUES ($1, $2, $3, $4, 'unknown', 'INTERRUPTED') ON CONFLICT DO NOTHING`,
        [randomUUID(), row.notification_id, row.attempt_count, row.claimed_provider],
      );
    }
  });
}

/**
 * Notification email stays off until its acceptance, whatever SMTP settings are present.
 * A channel that is off is not claimed: its records stay pending, use no attempt and expire
 * at their TTL. Records still within the TTL are claimed once the switch is turned on, and `revalidate` still applies.
 */
function openChannels(providers: Providers): Claimed["channel"][] {
  const open: Claimed["channel"][] = [];
  if (providers.sms.enabled?.() !== false) open.push("sms");
  if (process.env.NOTIFICATION_EMAIL_ENABLED === "true") open.push("email");
  return open;
}

async function claimOne(providers: Providers): Promise<Claimed | undefined> {
  return withTransaction(async (db) => (await query<Claimed>(
    `UPDATE notification_record SET status = 'sending', claimed_at = clock_timestamp(),
            attempt_count = attempt_count + 1, updated_at = clock_timestamp(),
            claimed_provider = CASE WHEN channel <> 'sms' THEN $3 ELSE COALESCE(failover_to, $2::text) END
      WHERE notification_id = (
        SELECT notification_id FROM notification_record
         WHERE status = 'pending' AND channel = ANY($1)
           AND next_attempt_at <= clock_timestamp() AND expires_at > clock_timestamp()
         ORDER BY next_attempt_at, created_at
         LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING notification_id, channel, contact_id, recipient_account_id, recipient_party_id, subject, body, attempt_count,
        event_type, COALESCE(template_key, event_type) AS template_key, route_event_type, incident_id, locale, template_version, failover_to, dedupe_key, asks::text[] AS asks`,
    [openChannels(providers), providers.sms.name, providers.email.name], db,
  ))[0]);
}

/**
 * Checked again immediately before the provider call, because a queued record can outlive
 * the facts it was made from. Returns why it must not be sent, or nothing.
 */
async function revalidate(item: Claimed): Promise<{ code: string; cancel?: boolean } | undefined> {
  const now = (await query<{ recovered: boolean; approved: boolean; superseded: boolean; routed: boolean; answered: boolean; closed: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM incident WHERE incident_id = $1 AND recovered_at IS NOT NULL) AS recovered,
            EXISTS (SELECT 1 FROM notification_template
                     WHERE template_key = $2 AND channel = $3 AND locale = $4 AND version = $5
                       AND published_at IS NOT NULL) AS approved,
            EXISTS (SELECT 1 FROM notification_template
                     WHERE template_key = $2 AND channel = $3 AND locale = $4 AND version = $5
                       AND status <> 'active') AS superseded,
            -- A support escalation goes to the group of the published policy, not through an alert route.
            EXISTS (SELECT 1 FROM alert_route r
                      JOIN recipient_group g ON g.group_id = r.group_id AND g.active
                      JOIN recipient_group_member m ON m.group_id = g.group_id
                     WHERE r.event_type = $6 AND r.channel = $3 AND m.contact_id = $7)
            OR EXISTS (SELECT 1 FROM recipient_group g JOIN recipient_group_member m ON m.group_id = g.group_id
                        WHERE g.active AND 'support-group:' || g.group_id = $6 AND m.contact_id = $7) AS routed,
            -- An overdue message is sent only while the ticket is open, unanswered and still has that deadline.
            $8::text IS NOT NULL AND NOT EXISTS (
              SELECT 1 FROM customer_ticket t
               WHERE t.ticket_id::text = split_part($8, ':', 2) AND t.status <> 'closed' AND t.first_responded_at IS NULL
                 AND date_trunc('milliseconds', t.first_response_due_at) = substring($8 from 'first_response:(.*)$')::timestamptz
            ) AS answered,
            -- The side has answered, or the reservation or its opportunity has closed, since the notice was queued.
            EXISTS (SELECT 1 FROM market_closed_subject WHERE subject_id = ANY($9::uuid[])) AS closed`,
    [item.incident_id, item.template_key, item.channel, item.locale, item.template_version, item.route_event_type, item.contact_id,
      item.event_type === "support.response_overdue" ? item.dedupe_key : null, item.asks],
  ))[0];
  if (now.recovered && !RECOVERY_EVENTS.includes(item.event_type)) return { code: "SUPERSEDED_BY_RECOVERY", cancel: true };
  if (now.answered) return { code: "TICKET_NO_LONGER_OVERDUE", cancel: true };
  if (now.closed) return { code: "CONFIRMATION_NO_LONGER_OPEN", cancel: true };
  if (!now.approved) return { code: "TEMPLATE_NOT_APPROVED" };
  // A newer publication replaced this text; the queued wording is no longer the approved one.
  if (now.superseded) return { code: "TEMPLATE_SUPERSEDED" };
  // Alert routes name operational contacts; a customer account is checked at its send.
  if (item.contact_id && !now.routed) return { code: "RECIPIENT_NOT_ROUTED" };
  return undefined;
}

type Sent = { provider: string | null; result: SendResult; final?: string; cancel?: boolean };

/** A customer e-mail or SMS goes only to an account that still acts for the party, at its verified address. */
async function sendToAccount(item: Claimed, account: string, providers: Providers, accounts: AccountContactPort): Promise<Sent> {
  const stop = (code: string, cancel = false): Sent =>
    ({ provider: null, result: { outcome: "unavailable", errorCode: code }, final: code, cancel });
  const blocked = await revalidate(item);
  if (blocked) return stop(blocked.code, blocked.cancel);
  let to: AccountAddress;
  try {
    if (!(await accounts.accountsOf(item.recipient_party_id!)).includes(account)) return stop("RECIPIENT_NOT_AUTHORIZED", true);
    to = await accounts.addressOf(account, item.channel, item.template_key);
  } catch {
    // Nothing was handed to a provider, so it is tried again.
    return { provider: null, result: { outcome: "unavailable", errorCode: "RECIPIENT_LOOKUP_FAILED" } };
  }
  if (to === false) return stop(item.channel === "sms" ? "SMS_NOT_ALLOWED_FOR_ACCOUNT" : "EMAIL_NOT_ALLOWED_FOR_ACCOUNT");
  if (!to) return stop("CONTACT_UNVERIFIED");
  if (typeof to === "string") return deliver(item, to, providers);
  if (!(await takeTestMail(item.notification_id))) return stop("TEST_EMAIL_LIMIT");
  return deliver(marked(item), to.testMailbox, providers);
}

/** The label test texts start with, once. */
const TEST_LABEL = "[آزمایشی] ";
const withLabel = (text: string): string => (text.startsWith(TEST_LABEL) ? text : TEST_LABEL + text);
const marked = (item: Claimed): Claimed =>
  ({ ...item, subject: item.subject === null ? null : withLabel(item.subject), body: withLabel(item.body) });

/** At most so many mails to test mailboxes in 24 hours; without a configured number, none. */
async function takeTestMail(notificationId: string): Promise<boolean> {
  const limit = Number(process.env.NOTIFICATION_TEST_EMAIL_DAILY_LIMIT ?? 0);
  if (!Number.isInteger(limit) || limit < 1) return false;
  return withTransaction(async (db) => {
    // One at a time, so that two workers cannot both take the last place.
    await db.query("SELECT pg_advisory_xact_lock(hashtext('test_email_limit'))");
    const taken = (await query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM notification_record
        WHERE test_recipient AND notification_id <> $1 AND status IN ('sending', 'accepted', 'unknown')
          AND updated_at > clock_timestamp() - interval '24 hours'`, [notificationId], db,
    ))[0].n;
    if (taken >= limit) return false;
    await db.query("UPDATE notification_record SET test_recipient = true WHERE notification_id = $1", [notificationId]);
    return true;
  });
}

async function deliver(item: Claimed, to: string, providers: Providers): Promise<Sent> {
  // International SMS is not activated: no provider document supports it yet.
  if (item.channel === "sms" && !to.startsWith("+98")) {
    return { provider: null, result: { outcome: "unavailable", errorCode: "INTERNATIONAL_SMS_DISABLED" }, final: "INTERNATIONAL_SMS_DISABLED" };
  }
  // A record that already failed over never returns to the first provider: without the second one it waits.
  const provider = item.channel === "sms" && item.failover_to
    ? [providers.sms, providers.smsFallback].find((p) => p?.name === item.failover_to)
    : providers[item.channel];
  if (!provider) return { provider: null, result: { outcome: "unavailable", errorCode: "FAILOVER_PROVIDER_UNAVAILABLE" } };
  try {
    const result = await provider.send({ to, subject: item.subject, text: item.body, messageKey: item.notification_id });
    return { provider: provider.name, result };
  } catch {
    // An adapter that throws says nothing about whether the message left.
    return { provider: provider.name, result: { outcome: "unknown", errorCode: "ADAPTER_ERROR" } };
  }
}

async function send(item: Claimed, providers: Providers, accounts: AccountContactPort): Promise<Sent> {
  if (item.recipient_account_id) return sendToAccount(item, item.recipient_account_id, providers, accounts);
  const column = item.channel === "sms" ? "phone" : "email";
  const contact = (await query<{ active: boolean; verified: boolean; cipher: string | null }>(
    `SELECT active, ${column}_verified_at IS NOT NULL AS verified, ${column}_cipher AS cipher
       FROM operational_contact WHERE contact_id = $1`,
    [item.contact_id],
  ))[0];
  const stop = (code: string, cancel = false): Sent =>
    ({ provider: null, result: { outcome: "unavailable", errorCode: code }, final: code, cancel });
  const blocked = await revalidate(item);
  if (blocked) return stop(blocked.code, blocked.cancel);
  if (!contact?.active || !contact.cipher) return stop("CONTACT_INACTIVE");
  if (!contact.verified) return stop("CONTACT_UNVERIFIED");
  let to: string;
  try {
    to = openContact(contact.cipher, `${item.contact_id}:${column}`);
  } catch {
    return { provider: null, result: { outcome: "unavailable", errorCode: "CONTACT_KEYS_UNAVAILABLE" } };
  }
  return deliver(item, to, providers);
}

/**
 * The second provider, when the first definitely did not take the message: it refused it, or no
 * call was made. Never after an unknown outcome, and only once for a record.
 */
function failoverTarget(item: Claimed, { provider, result, final }: Sent, providers: Providers): string | null {
  const second = providers.smsFallback?.name;
  return item.channel === "sms" && secondMayTry(result) && !final && !item.failover_to && provider === providers.sms.name
    && second && second !== provider && item.attempt_count < MAX_ATTEMPTS ? second : null;
}

async function record(item: Claimed, sent: Sent, providers: Providers): Promise<void> {
  const { provider, result, final, cancel } = sent;
  const failoverTo = failoverTarget(item, sent, providers);
  let status: string;
  if (result.outcome === "accepted" || result.outcome === "unknown") status = result.outcome;
  else status = cancel ? "cancelled" : final || item.attempt_count >= MAX_ATTEMPTS ? "failed" : "pending";
  const errorCode = result.outcome === "accepted" ? null : result.errorCode;
  const delay = failoverTo ? 0 : BACKOFF_SECONDS[Math.min(item.attempt_count, BACKOFF_SECONDS.length) - 1];
  await withTransaction(async (db) => {
    // Only the claim's owner settles it: a settled-abandoned record is left as it is.
    const settled = await query(
      `UPDATE notification_record
          SET status = $2, failure_code = $3, claimed_at = NULL, updated_at = clock_timestamp(),
              cancelled_at = CASE WHEN $2 = 'cancelled' THEN clock_timestamp() END,
              next_attempt_at = clock_timestamp() + make_interval(secs => $4),
              failover_to = COALESCE($6, failover_to), failover_reason = COALESCE($7, failover_reason)
        WHERE notification_id = $1 AND status = 'sending' AND attempt_count = $5
        RETURNING notification_id`,
      [item.notification_id, status, errorCode, delay, item.attempt_count, failoverTo, failoverTo ? errorCode : null], db,
    );
    // A cancellation before any provider call is no delivery attempt.
    if (!settled.length || status === "cancelled") return;
    await db.query(
      `INSERT INTO delivery_attempt (delivery_attempt_id, notification_id, attempt_no, provider, provider_message_id, outcome, error_code)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [randomUUID(), item.notification_id, item.attempt_count, provider,
        result.outcome === "accepted" ? result.providerMessageId : null, result.outcome, errorCode],
    );
  });
}

/** One pass of the delivery worker. Several instances may run; a row is claimed by one. */
export async function dispatchDue(
  providers: Providers, limit = 20, accounts: AccountContactPort = httpAccountContactPort,
): Promise<number> {
  await settleAbandoned();
  // Also catches a record returned to the queue after its incident recovered.
  await cancelObsoleteAlerts();
  await query(
    `UPDATE notification_record SET status = 'expired', failure_code = COALESCE(failure_code, 'TTL_EXPIRED'), updated_at = clock_timestamp()
      WHERE status = 'pending' AND expires_at <= clock_timestamp()`,
  );
  let handled = 0;
  while (handled < limit) {
    const item = await claimOne(providers);
    if (!item) break;
    await record(item, await send(item, providers, accounts), providers);
    handled++;
  }
  return handled;
}
