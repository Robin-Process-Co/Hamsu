/**
 * In-app notices of marketplace events (notifications.md §2, §4). Only events that name the trading
 * party concerned are handled; a text never names a counterparty (§6). The events are owned by
 * opportunity-service and competition-service; unknown fields are ignored.
 */
import { createHash, randomUUID } from "crypto";
import { describeUnexpectedError, logInfo } from "@hamsu/shared";
import type { PoolClient } from "pg";
import { ContractViolation } from "../alerts/contract";
import { DELIVERY_TTL_HOURS, tehranTime } from "../alerts/incidents";
import { DELIVERY_LOCALE, renderTemplate } from "../delivery/templates";
import { query, withTransaction } from "../infra/db";
import type { RecipientsPort } from "./recipients";

export const MARKET_QUEUE = "notification.marketplace";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Payload = Record<string, unknown>;
type Notice = { template: string; party: string; variables?: Record<string, string>; asks?: string[]; channels?: Array<"email" | "sms">; test?: boolean; testers?: string[]; until?: Date };

function partyOf(payload: Payload, field: string): string {
  const value = payload[field];
  if (typeof value !== "string" || !UUID_RE.test(value)) throw new ContractViolation(`Invalid marketplace event: ${field}`);
  return value;
}

/** Ids that may be absent: unknown or missing fields never refuse an event. */
function idsOf(payload: Payload, fields: string[]): string[] {
  return fields.map((f) => payload[f]).filter((v): v is string => typeof v === "string" && UUID_RE.test(v));
}

/**
 * `null` means "not known, where the test rule applies" (allocation.established), so it is labelled
 * too. An event without the field says nothing either way.
 */
const isTest = (payload: Payload): boolean => payload.synthetic_test === true || payload.synthetic_test === null;

/** Where only test accounts may act (D-362): every environment not named development or production. */
const testAccountsMayAct = (): boolean => !["development", "production"].includes(process.env.HAMSU_APP_ENV ?? "");

/** Events after which a reservation, or a whole opportunity, needs no further answer. */
const CLOSES: Record<string, string> = {
  "allocation.confirmed": "allocation_id",
  "allocation.finalized": "allocation_id",
  "allocation.released": "allocation_id",
  "allocation.established": "allocation_id",
  "allocation.confirmation_suspended": "allocation_id",
  "opportunity.cancelled": "opportunity_id",
};

/** One side's own answer to one allocation, as an id of its own in market_closed_subject. */
function sideOf(allocationId: unknown, side: string): string[] {
  if (typeof allocationId !== "string" || !UUID_RE.test(allocationId)) return [];
  const h = createHash("md5").update(`${allocationId.toLowerCase()}:${side}`).digest("hex");
  return [`${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`];
}

const RESULT_NOTICES = ["confirmation.result_organizer", "confirmation.result_winner"];
export const confirmationSmsNoticesEnabled = (): boolean => process.env.NOTIFICATION_CONFIRMATION_SMS_NOTICES_ENABLED === "true";

export const confirmationEmailNoticesEnabled = (): boolean => process.env.NOTIFICATION_CONFIRMATION_EMAIL_NOTICES_ENABLED === "true";

/** A notice that asks `side` to answer. A deadline that has passed is not announced, however late. */
function asking(template: string, payload: Payload, field: string, side: "participant" | "organizer"): Notice[] {
  const expires = new Date(String(payload[field]));
  if (Number.isNaN(expires.getTime())) throw new ContractViolation(`Invalid marketplace event: ${field}`);
  const party = partyOf(payload, `${side}_party_id`);
  if (expires.getTime() <= Date.now()) return [];
  // Shown only while the reservation, its opportunity and this side's answer are open.
  const asks = [...idsOf(payload, ["allocation_id", "opportunity_id"]), ...sideOf(payload.allocation_id, side)];
  // Decision D-291: the result is told by SMS too, behind a switch of its own.
  const channels: Notice["channels"] = RESULT_NOTICES.includes(template) && confirmationSmsNoticesEnabled() ? ["sms"] : undefined;
  return [{ template, party, variables: { deadline: tehranTime.format(expires) }, asks, channels, until: expires }];
}

/**
 * With `confirm_deadline` both sides confirm (D-291); without it, the winner alone answers. A held
 * window (`window_held`, deadline null) announces nothing: its start is announced by `extended`.
 */
function selected(template: string, payload: Payload): Notice[] {
  if (payload.confirm_deadline === undefined) return asking(template, payload, "reservation_expires_at", "participant");
  if (payload.confirm_deadline === null && payload.window_held === true) return [];
  return announced(payload);
}

const announced = (payload: Payload): Notice[] => [
  ...asking("confirmation.result_winner", payload, "confirm_deadline", "participant"),
  ...asking("confirmation.result_organizer", payload, "confirm_deadline", "organizer"),
];

/**
 * A later window end. Only one that names a disruption is called an extension (its text says the
 * disruption was verified); the start of a held window is announced as the result.
 */
function extended(payload: Payload): Notice[] {
  if (typeof payload.disruption_id !== "string") return announced(payload);
  return (["participant", "organizer"] as const)
    .flatMap((side) => asking("confirmation.deadline_extended", payload, "confirm_deadline", side));
}

/** One side confirmed: the other is asked again. Without a deadline on the event nothing is said. */
function sideConfirmed(payload: Payload): Notice[] {
  if (payload.side !== "participant" && payload.side !== "organizer") throw new ContractViolation("Invalid marketplace event: side");
  if (payload.confirm_deadline === undefined || payload.confirm_deadline === null) return [];
  return asking("confirmation.awaiting_you", payload, "confirm_deadline", payload.side === "participant" ? "organizer" : "participant");
}

/** One notice to the party named by `field`. An event that does not carry the field yet says nothing. */
const toParty = (template: string, payload: Payload, field: string, variables?: Record<string, string>): Notice[] =>
  (payload[field] === undefined ? [] : [{ template, party: partyOf(payload, field), variables }]);

/** The reason of a rejection is always shown to the organizer (D-019). */
function rejected(payload: Payload): Notice[] {
  if (typeof payload.reason !== "string") throw new ContractViolation("Invalid marketplace event: reason");
  return toParty("market.opportunity_rejected", payload, "organizer_party_id", { reason: payload.reason });
}

/** One page of the participants of a cancelled competition (TD-036). */
function cancelledFor(payload: Payload): Notice[] {
  const parties = payload.participant_party_ids;
  if (!Array.isArray(parties)) throw new ContractViolation("Invalid marketplace event: participant_party_ids");
  return parties.map((party) => ({ template: "market.opportunity_cancelled", party: partyOf({ party }, "party") }));
}

/** An unanswered confirmation has its own text; a winner who declined is told nothing. */
function released(payload: Payload): Notice[] {
  if (payload.reason === "declined_by_participant") return [];
  const template = payload.reason === "response_deadline_expired" ? "confirmation.lapsed" : "market.allocation_released";
  return toParty(template, payload, "participant_party_id");
}

const bothParties = (template: string, payload: Payload): Notice[] =>
  ["participant_party_id", "organizer_party_id"].map((field) => ({ template, party: partyOf(payload, field) }));

/** Outside MARKET_EVENTS: its queue binding needs the switch of its own. */
export const INVOICE_EVENT = "fee.invoice_issued";
export const INVOICE_TEMPLATE = "invoice.issued";
export const invoiceNoticesEnabled = (): boolean => process.env.NOTIFICATION_INVOICE_NOTICES_ENABLED === "true";

/** The number only: no amount, and nothing that reads as paid (notifications.md §4). */
function invoiced(payload: Payload): Notice[] {
  if (!invoiceNoticesEnabled()) return [];
  if (typeof payload.invoice_number !== "string" || !payload.invoice_number) {
    throw new ContractViolation("Invalid marketplace event: invoice_number");
  }
  return [{ template: INVOICE_TEMPLATE, party: partyOf(payload, "liable_party_id"), variables: { number: payload.invoice_number }, channels: ["email"] }];
}

export const SETTLEMENT_EVENT = "fee.invoice_settlement_changed";
export const paymentNoticesEnabled = (): boolean => process.env.NOTIFICATION_PAYMENT_NOTICES_ENABLED === "true";

/** To the liable party: payment confirmed, or an earlier confirmation withdrawn (D-179). No amount and no reason. */
function settlementChanged(payload: Payload): Notice[] {
  if (!paymentNoticesEnabled()) return [];
  const settled = payload.resulting_status === "settled";
  if (!settled && payload.previous_status !== "settled") return [];
  const party = partyOf(payload, "trading_party_id");
  const notice: Notice = settled ? { template: "payment.confirmed", party } : { template: "payment.withdrawn", party, channels: ["email"] };
  return [notice];
}

/** The label test texts start with (as the test legal documents), so a test invoice is never read as a real one. */
const labelled = <T extends { subject: string | null; body: string }>(message: T | null, test?: boolean): T | null =>
  (message && test
    ? { ...message, subject: message.subject === null ? null : `[آزمایشی] ${message.subject}`, body: `[آزمایشی] ${message.body}` }
    : message);

const NOTICES: Record<string, (payload: Payload) => Notice[]> = {
  [SETTLEMENT_EVENT]: settlementChanged,
  [INVOICE_EVENT]: invoiced,
  "allocation.created": (p) => selected("market.allocation_selected", p),
  "reserve.invited": (p) => selected("market.reserve_invited", p),
  "allocation.confirmed": (p) => [{ template: "market.allocation_confirmed", party: partyOf(p, "organizer_party_id") }],
  "allocation.finalized": (p) => bothParties("market.allocation_finalized", p),
  "allocation.side_confirmed": sideConfirmed,
  "allocation.confirmation_deadline_extended": extended,
  // N2 (D-336): in the application and by e-mail, without SMS.
  "allocation.established": (p) => bothParties("confirmation.established", p)
    .map((notice): Notice => ({ ...notice, channels: confirmationEmailNoticesEnabled() ? ["email"] : undefined })),
  "allocation.confirmation_suspended": (p) => [{ template: "confirmation.suspended", party: partyOf(p, "organizer_party_id") }],
  // Every release closes the reservation.
  "allocation.released": released,
  // Told once, when the last required approval is given.
  "opportunity.approved": (p) => (Number(p.approvals) >= Number(p.required_approvals)
    ? toParty("market.opportunity_approved", p, "organizer_party_id") : []),
  "opportunity.rejected": rejected,
  "competition.closed_no_winner": (p) => toParty("market.competition_no_winner", p, "organizer_party_id"),
  "competition.cancellation_recipients": cancelledFor,
  "offer.invalidated": (p) => toParty("market.offer_invalidated", p, "participant_party_id"),
  "offer.autobid_suspended": (p) => toParty("market.autobid_suspended", p, "participant_party_id"),
  "offer.autobid_resumed": (p) => toParty("market.autobid_resumed", p, "participant_party_id"),
  "offer.autobid_stopped": (p) => [{ template: "market.autobid_stopped", party: partyOf(p, "participant_party_id") }],
  // An organizer who cancels needs no notice of it. Participants are named by the recipients event (TD-036).
  "opportunity.cancelled": (p) => (p.cancelled_by === "admin"
    ? [{ template: "market.opportunity_cancelled", party: partyOf(p, "organizer_party_id") }] : []),
  "opportunity.remainder_not_published": (p) => [{ template: "market.remainder_not_published", party: partyOf(p, "organizer_party_id") }],
};

export const MARKET_EVENTS = Object.keys(NOTICES).filter((type) => type !== INVOICE_EVENT && type !== SETTLEMENT_EVENT);

export type MarketResult = "notified" | "duplicate" | "ignored" | "deferred";

export async function applyMarketEvent(envelope: unknown, recipients: RecipientsPort): Promise<MarketResult> {
  const e = (envelope ?? {}) as Record<string, unknown>;
  const eventType = e.event_type as string;
  if (!MARKET_EVENTS.includes(eventType) && eventType !== INVOICE_EVENT && eventType !== SETTLEMENT_EVENT) throw new ContractViolation("Invalid marketplace event: event_type");
  const eventId = e.event_id;
  if (typeof eventId !== "string" || !UUID_RE.test(eventId)) throw new ContractViolation("Invalid marketplace event: event_id");
  const payload = (e.payload ?? {}) as Payload;
  // Every notice of a marked event is labelled, whatever its type: one that can reach a test account says so.
  const test = isTest(payload);
  const notices = NOTICES[eventType](payload).map((notice): Notice => ({ ...notice, test }));
  // Kept before anything can defer or ignore the event: the selection it answers may still be waiting.
  const closed = CLOSES[eventType] ? idsOf(payload, [CLOSES[eventType]])
    : eventType === "allocation.side_confirmed" ? sideOf(payload.allocation_id, String(payload.side)) : [];
  if (closed.length) await query("INSERT INTO market_closed_subject (subject_id) VALUES ($1) ON CONFLICT DO NOTHING", closed);
  if (!notices.length) {
    await forget(eventId);
    return "ignored";
  }
  // Read before the transaction: no database lock is held while another service answers.
  const addressed: Array<Notice & { accounts: string[] }> = [];
  try {
    for (const notice of notices) addressed.push({ ...notice, accounts: await recipients.accountsOf(notice.party) });
    // Where the event says nothing about a test, the recipients are asked about, all at once.
    if (payload.synthetic_test === undefined && testAccountsMayAct()) {
      const all = [...new Set(addressed.flatMap((notice) => notice.accounts))];
      // identity-service answers ids in lower case.
      const testers = (all.length ? (await recipients.testAccountsOf?.(all)) ?? [] : []).map((id) => id.toLowerCase());
      for (const notice of addressed) notice.testers = testers;
    }
  } catch (err) {
    // Whatever the cause, the event leaves the queue and is applied again later.
    logInfo("notification-service", "market_event_deferred", describeUnexpectedError(err));
    await defer(eventId, eventType, envelope);
    return "deferred";
  }

  return withTransaction(async (db) => {
    await db.query("DELETE FROM market_deferred_event WHERE event_id = $1", [eventId]);
    const fresh = await query(
      "INSERT INTO event_inbox (event_id, event_type) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING event_id",
      [eventId, eventType], db,
    );
    if (!fresh.length) return "duplicate";
    let shown = 0;
    for (const notice of addressed) {
      if (notice.asks?.length && (await query("SELECT 1 FROM market_closed_subject WHERE subject_id = ANY($1::uuid[])", [notice.asks], db)).length) continue;
      await record(db, eventId, eventType, notice);
      shown += 1;
    }
    return shown ? "notified" : "ignored";
  });
}

/** One record per account. Without an approved text or a recipient nothing is shown, and the record says why. */
async function record(db: PoolClient, eventId: string, eventType: string, notice: Notice & { accounts: string[] }): Promise<void> {
  const rendered = await renderTemplate(db, notice.template, "in_app", notice.variables ?? {});
  for (const account of notice.accounts.length ? notice.accounts : [null]) {
    const test = notice.test || (!!account && !!notice.testers?.includes(account.toLowerCase()));
    const message = labelled(rendered, test);
    const failure = !account ? "NO_RECIPIENT" : !message ? "TEMPLATE_NOT_APPROVED" : null;
    const notificationId = randomUUID();
    await db.query(
      `INSERT INTO notification_record
         (notification_id, class, event_type, dedupe_key, recipient_kind, recipient_account_id, recipient_party_id, channel,
          locale, template_version, subject, body, status, failure_code, expires_at, correlation_event_id, template_key)
       VALUES ($1, 'critical', $2, $3, $4, $5, $6, 'in_app', $7, $8, $9, $10, $11, $12,
               clock_timestamp() + make_interval(hours => $13), $14, $15)`,
      [notificationId, eventType, `market:${eventId}:${notice.template}:${notice.party}`, account ? "account" : "none", account,
        notice.party, message?.locale ?? DELIVERY_LOCALE, message?.version ?? 0, message?.subject ?? null, message?.body ?? "",
        failure ? "failed" : "delivered", failure, DELIVERY_TTL_HOURS, eventId, notice.template],
    );
    if (!failure) {
      await db.query(
        "INSERT INTO in_app_inbox_item (inbox_item_id, notification_id, recipient_account_id) VALUES ($1, $2, $3)",
        [randomUUID(), notificationId, account],
      );
    }
    for (const channel of account ? notice.channels ?? [] : []) await queue(db, eventId, eventType, { ...notice, test }, account!, channel);
  }
}

/** Queued for the delivery worker. No address is stored: it is read from identity-service at each send. */
async function queue(
  db: PoolClient, eventId: string, eventType: string, notice: Notice, account: string, channel: "email" | "sms",
): Promise<void> {
  const message = labelled(await renderTemplate(db, notice.template, channel, notice.variables ?? {}), notice.test);
  await db.query(
    `INSERT INTO notification_record
       (notification_id, class, event_type, dedupe_key, recipient_kind, recipient_account_id, recipient_party_id, channel,
        locale, template_version, subject, body, status, failure_code, expires_at, correlation_event_id, template_key, asks)
     VALUES ($1, 'critical', $2, $3, 'account', $4, $5, $15, $6, $7, $8, $9, $10, $11,
             -- A text that asks for an answer "by" a deadline never leaves after it.
             LEAST(clock_timestamp() + make_interval(hours => $12), $16::timestamptz), $13, $14, $17::uuid[])`,
    [randomUUID(), eventType, `market:${eventId}:${notice.template}:${notice.party}`, account, notice.party,
      message?.locale ?? DELIVERY_LOCALE, message?.version ?? 0, message?.subject ?? null, message?.body ?? "",
      message ? "pending" : "failed", message ? null : "TEMPLATE_NOT_APPROVED", DELIVERY_TTL_HOURS, eventId, notice.template, channel, notice.until ?? null, notice.asks ?? null],
  );
}

async function forget(eventId: string): Promise<void> {
  await query("DELETE FROM market_deferred_event WHERE event_id = $1", [eventId]);
}

/** Waits one minute, then twice as long each time, at most six hours. It never gives up. */
async function defer(eventId: string, eventType: string, envelope: unknown): Promise<void> {
  await query(
    `INSERT INTO market_deferred_event AS d (event_id, event_type, envelope, next_attempt_at)
     VALUES ($1, $2, $3::jsonb, clock_timestamp() + interval '1 minute')
     ON CONFLICT (event_id) DO UPDATE SET attempts = d.attempts + 1,
       next_attempt_at = clock_timestamp() + LEAST(interval '1 minute' * power(2, LEAST(d.attempts, 9)), interval '6 hours')`,
    [eventId, eventType, JSON.stringify(envelope)],
  );
}

/**
 * Applies the deferred events that are due. The first whose recipients still cannot be read ends
 * the pass, so that an unreachable identity-service costs one call, not one per event. One that
 * fails for another reason waits its turn again and the others go on. A pass stops starting new
 * events after its time budget, so that it never holds the worker loop for long.
 */
export async function replayDeferred(recipients: RecipientsPort, budgetMs = 10_000): Promise<number> {
  const due = await query<{ event_id: string; event_type: string; envelope: unknown }>(
    "SELECT event_id, event_type, envelope FROM market_deferred_event WHERE next_attempt_at <= clock_timestamp() ORDER BY next_attempt_at LIMIT 20",
  );
  const until = Date.now() + budgetMs;
  let applied = 0;
  for (const row of due) {
    if (Date.now() >= until) break;
    try {
      if ((await applyMarketEvent(row.envelope, recipients)) === "deferred") break;
      applied += 1;
    } catch (err) {
      logInfo("notification-service", "market_replay_failed", describeUnexpectedError(err));
      await defer(row.event_id, row.event_type, row.envelope);
    }
  }
  return applied;
}
