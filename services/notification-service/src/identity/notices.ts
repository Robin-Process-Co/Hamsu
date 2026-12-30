/**
 * In-app notices of identity events (sent by identity-service). Each event names the accounts to
 * tell; no name, reason, document or contact data is read or shown.
 */
import { randomUUID } from "crypto";
import type { PoolClient } from "pg";
import { ContractViolation } from "../alerts/contract";
import { DELIVERY_TTL_HOURS } from "../alerts/incidents";
import { DELIVERY_LOCALE, renderTemplate } from "../delivery/templates";
import { query, withTransaction } from "../infra/db";

export const IDENTITY_QUEUE = "notification.identity";
export const IDENTITY_EVENTS = [
  "identity.verification_status_changed", "identity.representative_replaced", "identity.passport_expiring",
];
/**
 * A company verification has several cases: the same progress notice is shown once a day, unless a
 * correction or rejection came in between.
 */
export const REPEAT_HOURS = 24;
const SETBACKS = ["identity.verification_correction", "identity.verification_rejected"];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Payload = Record<string, unknown>;
type Notice = { template: string; account: string; variables?: Record<string, string>; oncePerDay?: boolean };

const fail = (field: string): never => {
  throw new ContractViolation(`Invalid identity event: ${field}`);
};
const id = (payload: Payload, field: string): string => {
  const value = payload[field];
  return typeof value === "string" && UUID_RE.test(value) ? value : fail(field);
};

function statusChanged(p: Payload): Notice[] {
  const account = id(p, "account_id");
  switch (p.status) {
    case "under_review":
      return [{ template: "identity.verification_under_review", account, oncePerDay: true }];
    case "approved":
      // Only `complete` says that every case the account needs is approved; a party can exist before.
      return p.complete === true ? [{ template: "identity.verification_approved", account, oncePerDay: true }] : [];
    case "correction_required":
      return [{ template: "identity.verification_correction", account }];
    case "rejected":
      return [{ template: "identity.verification_rejected", account }];
    default:
      return fail("status");
  }
}

function representativeReplaced(p: Payload): Notice[] {
  const added: Notice = { template: "identity.representative_added", account: id(p, "new_account_id") };
  return p.previous_account_id === null || p.previous_account_id === undefined
    ? [added] : [added, { template: "identity.representative_removed", account: id(p, "previous_account_id") }];
}

function passportExpiring(p: Payload): Notice[] {
  if (![30, 7, 1].includes(p.days_left as number)) fail("days_left");
  return [{
    template: "identity.passport_expiring", account: id(p, "account_id"),
    variables: { days: new Intl.NumberFormat("fa-IR").format(p.days_left as number) },
  }];
}

const NOTICES: Record<string, (payload: Payload) => Notice[]> = {
  "identity.verification_status_changed": statusChanged,
  "identity.representative_replaced": representativeReplaced,
  "identity.passport_expiring": passportExpiring,
};

export type IdentityResult = "notified" | "duplicate" | "ignored";

export async function applyIdentityEvent(envelope: unknown): Promise<IdentityResult> {
  const e = (envelope ?? {}) as Record<string, unknown>;
  const eventType = e.event_type as string;
  if (!IDENTITY_EVENTS.includes(eventType)) fail("event_type");
  if (e.schema_version !== 1) fail("schema_version");
  const eventId = id(e, "event_id");
  const notices = NOTICES[eventType]((e.payload ?? {}) as Payload);
  if (!notices.length) return "ignored";
  return withTransaction(async (db) => {
    const fresh = await query(
      "INSERT INTO event_inbox (event_id, event_type) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING event_id",
      [eventId, eventType], db,
    );
    if (!fresh.length) return "duplicate";
    let shown = 0;
    for (const notice of notices) shown += await record(db, eventId, eventType, notice);
    return shown ? "notified" : "ignored";
  });
}

/** Without an approved text nothing is shown, and the record says why. */
async function record(db: PoolClient, eventId: string, eventType: string, notice: Notice): Promise<number> {
  if (notice.oncePerDay) {
    // Serializes two cases of one account that arrive together.
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${notice.template}:${notice.account}`]);
    const recent = await query(
      `SELECT 1 FROM notification_record shown WHERE recipient_account_id = $1 AND template_key = $2 AND status = 'delivered'
          AND created_at > clock_timestamp() - make_interval(hours => $3)
          AND NOT EXISTS (SELECT 1 FROM notification_record later WHERE later.recipient_account_id = $1
                AND later.template_key = ANY($4::text[]) AND later.created_at > shown.created_at)`,
      [notice.account, notice.template, REPEAT_HOURS, SETBACKS], db,
    );
    if (recent.length) return 0;
  }
  const message = await renderTemplate(db, notice.template, "in_app", notice.variables ?? {});
  const notificationId = randomUUID();
  await db.query(
    `INSERT INTO notification_record
       (notification_id, class, event_type, dedupe_key, recipient_kind, recipient_account_id, channel,
        locale, template_version, subject, body, status, failure_code, expires_at, correlation_event_id, template_key)
     VALUES ($1, 'critical', $2, $3, 'account', $4, 'in_app', $5, $6, $7, $8, $9, $10,
             clock_timestamp() + make_interval(hours => $11), $12, $13)`,
    [notificationId, eventType, `identity:${eventId}:${notice.template}:${notice.account}`, notice.account,
      message?.locale ?? DELIVERY_LOCALE, message?.version ?? 0, message?.subject ?? null, message?.body ?? "",
      message ? "delivered" : "failed", message ? null : "TEMPLATE_NOT_APPROVED", DELIVERY_TTL_HOURS, eventId, notice.template],
  );
  if (message) {
    await db.query(
      "INSERT INTO in_app_inbox_item (inbox_item_id, notification_id, recipient_account_id) VALUES ($1, $2, $3)",
      [randomUUID(), notificationId, notice.account],
    );
  }
  return 1;
}
