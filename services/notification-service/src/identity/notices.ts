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
  "identity.passport_expired", "identity.representative_change_received", "identity.recheck_received",
  "identity.service_disrupted",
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

/** Either side may be absent, never both: a first representative, or an end without a successor. */
function representativeReplaced(p: Payload): Notice[] {
  const named = (field: string) => (p[field] === null || p[field] === undefined ? null : id(p, field));
  const added = named("new_account_id");
  const removed = named("previous_account_id");
  if (!added && !removed) fail("new_account_id");
  return [
    ...(added ? [{ template: "identity.representative_added", account: added }] : []),
    ...(removed ? [{ template: "identity.representative_removed", account: removed }] : []),
  ];
}

/** `days_left` is the real number of days, which can differ from the reminder step it belongs to. */
function passportExpiring(p: Payload): Notice[] {
  const days = p.days_left as number;
  if (!Number.isInteger(days) || days < 1 || days > 30) fail("days_left");
  return [{
    template: "identity.passport_expiring", account: id(p, "account_id"),
    variables: { days: new Intl.NumberFormat("fa-IR").format(days) },
  }];
}

/** Events that name one account and have one text of the same name. */
const toAccount = (template: string) => (p: Payload): Notice[] => [{ template, account: id(p, "account_id") }];

const NOTICES: Record<string, (payload: Payload) => Notice[]> = {
  "identity.verification_status_changed": statusChanged,
  "identity.representative_replaced": representativeReplaced,
  "identity.passport_expiring": passportExpiring,
  "identity.passport_expired": toAccount("identity.passport_expired"),
  "identity.representative_change_received": toAccount("identity.representative_change_received"),
  "identity.recheck_received": toAccount("identity.recheck_received"),
  // Sent only where identity-service knows whom an outage stopped; a day of failures is one notice.
  "identity.service_disrupted": (p) => [{ template: "identity.service_disrupted", account: id(p, "account_id"), oncePerDay: true }],
};

export type IdentityResult = "notified" | "duplicate" | "ignored";

export async function applyIdentityEvent(envelope: unknown): Promise<IdentityResult> {
  const e = (envelope ?? {}) as Record<string, unknown>;
  const eventType = e.event_type as string;
  if (!IDENTITY_EVENTS.includes(eventType)) fail("event_type");
  if (e.schema_version !== 1) fail("schema_version");
  const eventId = id(e, "event_id");
  const payload = (e.payload ?? {}) as Payload;
  const notices = NOTICES[eventType](payload);
  // A change that identity-service names is told once, however often an event of it is made.
  const change = typeof payload.change_id === "string" && payload.change_id ? payload.change_id.slice(0, 100) : eventId;
  if (!notices.length) return "ignored";
  return withTransaction(async (db) => {
    const fresh = await query(
      "INSERT INTO event_inbox (event_id, event_type) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING event_id",
      [eventId, eventType], db,
    );
    if (!fresh.length) return "duplicate";
    let shown = 0;
    for (const notice of notices) shown += await record(db, eventId, change, eventType, notice);
    return shown ? "notified" : "ignored";
  });
}

/** Without an approved text nothing is shown, and the record says why. */
async function record(db: PoolClient, eventId: string, change: string, eventType: string, notice: Notice): Promise<number> {
  const dedupeKey = `identity:${change}:${notice.template}:${notice.account}`;
  if ((await query("SELECT 1 FROM notification_record WHERE dedupe_key = $1", [dedupeKey], db)).length) return 0;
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
    [notificationId, eventType, dedupeKey, notice.account,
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
