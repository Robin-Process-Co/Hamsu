/**
 * In-app notices of marketplace events (notifications.md §2, §4). Only events that name the trading
 * party concerned are handled; a text never names a counterparty (§6). The events are owned by
 * opportunity-service and competition-service; unknown fields are ignored.
 */
import { randomUUID } from "crypto";
import type { PoolClient } from "pg";
import { ContractViolation } from "../alerts/contract";
import { DELIVERY_TTL_HOURS, tehranTime } from "../alerts/incidents";
import { DELIVERY_LOCALE, renderTemplate } from "../delivery/templates";
import { query, withTransaction } from "../infra/db";
import type { RecipientsPort } from "./recipients";

export const MARKET_QUEUE = "notification.marketplace";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Payload = Record<string, unknown>;
type Notice = { template: string; party: string; variables?: Record<string, string> };

function partyOf(payload: Payload, field: string): string {
  const value = payload[field];
  if (typeof value !== "string" || !UUID_RE.test(value)) throw new ContractViolation(`Invalid marketplace event: ${field}`);
  return value;
}

function selected(template: string, payload: Payload): Notice[] {
  const expires = new Date(String(payload.reservation_expires_at));
  if (Number.isNaN(expires.getTime())) throw new ContractViolation("Invalid marketplace event: reservation_expires_at");
  return [{ template, party: partyOf(payload, "participant_party_id"), variables: { deadline: tehranTime.format(expires) } }];
}

const NOTICES: Record<string, (payload: Payload) => Notice[]> = {
  "allocation.created": (p) => selected("market.allocation_selected", p),
  "reserve.invited": (p) => selected("market.reserve_invited", p),
  "allocation.confirmed": (p) => [{ template: "market.allocation_confirmed", party: partyOf(p, "organizer_party_id") }],
  "allocation.finalized": (p) => ["participant_party_id", "organizer_party_id"]
    .map((field) => ({ template: "market.allocation_finalized", party: partyOf(p, field) })),
  "offer.autobid_stopped": (p) => [{ template: "market.autobid_stopped", party: partyOf(p, "participant_party_id") }],
  // An organizer who cancels needs no notice of it. Participants wait for the event that names them (TD-036).
  "opportunity.cancelled": (p) => (p.cancelled_by === "admin"
    ? [{ template: "market.opportunity_cancelled", party: partyOf(p, "organizer_party_id") }] : []),
  "opportunity.remainder_not_published": (p) => [{ template: "market.remainder_not_published", party: partyOf(p, "organizer_party_id") }],
};

export const MARKET_EVENTS = Object.keys(NOTICES);

export type MarketResult = "notified" | "duplicate" | "ignored";

export async function applyMarketEvent(envelope: unknown, recipients: RecipientsPort): Promise<MarketResult> {
  const e = (envelope ?? {}) as Record<string, unknown>;
  const eventType = e.event_type as string;
  if (!MARKET_EVENTS.includes(eventType)) throw new ContractViolation("Invalid marketplace event: event_type");
  const eventId = e.event_id;
  if (typeof eventId !== "string" || !UUID_RE.test(eventId)) throw new ContractViolation("Invalid marketplace event: event_id");
  const notices = NOTICES[eventType]((e.payload ?? {}) as Payload);
  if (!notices.length) return "ignored";
  // Read before the transaction: no database lock is held while another service answers.
  const addressed: Array<Notice & { accounts: string[] }> = [];
  for (const notice of notices) addressed.push({ ...notice, accounts: await recipients.accountsOf(notice.party) });

  return withTransaction(async (db) => {
    const fresh = await query(
      "INSERT INTO event_inbox (event_id, event_type) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING event_id",
      [eventId, eventType], db,
    );
    if (!fresh.length) return "duplicate";
    for (const notice of addressed) await record(db, eventId, eventType, notice);
    return "notified";
  });
}

/** One record per account. Without an approved text or a recipient nothing is shown, and the record says why. */
async function record(db: PoolClient, eventId: string, eventType: string, notice: Notice & { accounts: string[] }): Promise<void> {
  const message = await renderTemplate(db, notice.template, "in_app", notice.variables ?? {});
  for (const account of notice.accounts.length ? notice.accounts : [null]) {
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
  }
}
