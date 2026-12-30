import { getPool, query, type Db } from "../infra/db";

/** The envelope that every service of the Main plane sends (Decision D-065). */
export type Envelope = { event_id: string; event_type: string; payload?: Record<string, unknown> | null };

export const AUDIT_RECORDED = "audit.recorded";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** With its offset: a time without one would be read in the time zone of whoever reads it. */
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;
const ACTION = /^[a-z][a-z0-9_-]*(\.[a-z0-9_-]+)+$/;
const FIELDS = [
  "occurred_at", "actor_id", "role", "action", "target_resource_id", "ip_address", "status", "justification",
  "correction_of_audit_id", "config_version_id", "correlation_event_id", "snapshot",
];

/** Names the field and never its value: the message reaches the log. */
const refuse = (field: string, why: string): never => {
  throw new Error(`${AUDIT_RECORDED}: ${field} ${why}`);
};
function text(value: unknown, field: string): string {
  return typeof value === "string" && value.trim() !== "" ? value : refuse(field, "is missing");
}
const optionalText = (value: unknown, field: string) => (value === null || value === undefined ? null : text(value, field));
function uuid(value: unknown, field: string): string {
  return typeof value === "string" && UUID.test(value) ? value.toLowerCase() : refuse(field, "is not an id");
}
const optionalUuid = (value: unknown, field: string) => (value === null || value === undefined ? null : uuid(value, field));

/**
 * Applies `audit.recorded` (contract: Docs/audit-log.md §12.5). The event id is the id of the record, so
 * the same event delivered again changes nothing. One that states other facts under a recorded id is
 * refused, never written over; the consumer then dead-letters it for a person to look at. A field outside
 * the contract is refused too, so that nothing a service sends is dropped without notice.
 */
export async function recordAudit(envelope: Envelope, db: Db = getPool()): Promise<"recorded" | "already_recorded"> {
  const p = envelope.payload ?? {};
  // The name of an unknown field comes from the sender, so only their number is stated.
  const unknown = Object.keys(p).filter((name) => !FIELDS.includes(name)).length;
  if (unknown > 0) refuse("payload", `has ${unknown} field(s) outside the contract`);
  const at = p.occurred_at;
  if (typeof at !== "string" || !TIME.test(at) || Number.isNaN(Date.parse(at))) refuse("occurred_at", "is not a time with an offset");
  const action = text(p.action, "action");
  if (!ACTION.test(action)) refuse("action", "is not an action code");
  const snapshot = p.snapshot;
  if (snapshot === null || typeof snapshot !== "object" || Array.isArray(snapshot)) refuse("snapshot", "is not an object");
  const values = [
    uuid(envelope.event_id, "event_id"), at, text(p.actor_id, "actor_id"), optionalText(p.role, "role"), action,
    optionalText(p.target_resource_id, "target_resource_id"), optionalText(p.ip_address, "ip_address"), text(p.status, "status"),
    optionalText(p.justification, "justification"), optionalUuid(p.correction_of_audit_id, "correction_of_audit_id"),
    optionalUuid(p.config_version_id, "config_version_id"), optionalUuid(p.correlation_event_id, "correlation_event_id"), JSON.stringify(snapshot),
  ];
  const inserted = await query(
    `INSERT INTO audit_record (audit_id, "timestamp", actor_id, role, action, target_resource_id, ip_address, status, justification,
       correction_of_audit_id, config_version_id, correlation_event_id, frozen_snapshot)
     VALUES ($1::uuid, $2::timestamptz, $3, $4, $5, $6, $7, $8, $9, $10::uuid, $11::uuid, $12::uuid, $13::jsonb)
     ON CONFLICT (audit_id) DO NOTHING
     RETURNING audit_id`,
    values, db);
  if (inserted.length === 1) return "recorded";
  const same = await query(
    `SELECT 1 FROM audit_record WHERE audit_id = $1::uuid
       AND ("timestamp", actor_id, role, action, target_resource_id, ip_address, status, justification,
            correction_of_audit_id, config_version_id, correlation_event_id, frozen_snapshot)
         IS NOT DISTINCT FROM ($2::timestamptz, $3::text, $4::text, $5::text, $6::text, $7::text, $8::text, $9::text,
            $10::uuid, $11::uuid, $12::uuid, $13::jsonb)`,
    values, db);
  return same.length === 1 ? "already_recorded" : refuse("the event", "states other facts than the record that exists");
}
