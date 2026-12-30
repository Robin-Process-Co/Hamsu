import { isIP } from "net";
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

/** The senders and the roles of the contract. A service or role is added in the change that first sends it. */
const SERVICES = ["identity-service", "opportunity-service", "competition-service", "contract-service", "notification-service", "config-service"];
const ROLES = ["organizer", "participant", "operator", "system"];

/** Names the field and never its value: only a message of this class reaches the log. */
export class AuditRefused extends Error {}
const refuse = (field: string, why: string): never => {
  throw new AuditRefused(`${AUDIT_RECORDED}: ${field} ${why}`);
};
/** Lower-case code: no name, number, address or sentence of a person has this form. */
const CODE = /^[a-z][a-z0-9_.-]{0,99}$/;
const isCode = (v: unknown): boolean => typeof v === "string" && CODE.test(v);
const isUuid = (v: unknown): boolean => typeof v === "string" && UUID.test(v);
const isTime = (v: unknown): boolean => typeof v === "string" && TIME.test(v) && !Number.isNaN(Date.parse(v));
const isDecimal = (v: unknown): boolean => typeof v === "string" && /^-?(0|[1-9]\d{0,19})(\.\d{1,18})?$/.test(v);

/** What a snapshot may hold (audit-log.md §12.5). The first sender of a further fact adds it here, with its form. */
const FACTS: Record<string, (v: unknown) => boolean> = {
  service: (v) => SERVICES.includes(v as string),
  permission: (v) => typeof v === "string" && /^[a-z][a-z0-9_]*:[a-z][a-z0-9_]*$/.test(v),
  state: isCode,
  previous_state: isCode,
  party_id: isUuid,
  version_id: isUuid,
  amount: isDecimal,
  rate: isDecimal,
  quantity: isDecimal,
  currency: (v) => typeof v === "string" && /^[A-Z]{3}$/.test(v),
  unit: isCode,
  effective_at: isTime,
  reason_recorded: (v) => v === true,
  reason_table: (v) => typeof v === "string" && /^[a-z][a-z0-9_]{0,62}$/.test(v),
  reason_row_id: isUuid,
};
const SNAPSHOT = new Map(Object.entries(FACTS));
function snapshotOf(value: unknown, justification: unknown): string {
  if (value === null || typeof value !== "object" || Array.isArray(value)) refuse("snapshot", "is not an object");
  const facts = value as Record<string, unknown>;
  const names = Object.keys(facts);
  const unknown = names.filter((name) => !SNAPSHOT.has(name)).length;
  if (unknown > 0) refuse("snapshot", `has ${unknown} field(s) outside the contract`);
  for (const name of names) if (!SNAPSHOT.get(name)?.(facts[name])) refuse(`snapshot.${name}`, "does not have the form of the contract");
  if (!names.includes("service")) refuse("snapshot.service", "is missing");
  const reference = ["reason_recorded", "reason_table", "reason_row_id"].filter((name) => names.includes(name)).length;
  if (reference !== 0 && reference !== 3) refuse("snapshot", "refers to a reason incompletely");
  if (reference === 3 && justification !== null && justification !== undefined) refuse("justification", "is stated beside a reference to it");
  return JSON.stringify(facts);
}
function code(value: unknown, field: string): string {
  return isCode(value) ? (value as string) : refuse(field, "is not a code");
}
const optional = <T>(read: (value: unknown, field: string) => T, value: unknown, field: string): T | null => (value === null || value === undefined ? null : read(value, field));
/** The id of a record, or the code of a thing that has no other id, such as a configuration key. */
const target = (value: unknown, field: string): string => (isUuid(value) ? uuid(value, field) : code(value, field));
const role = (value: unknown, field: string): string => (ROLES.includes(value as string) ? (value as string) : refuse(field, "is not a role of the contract"));
const address = (value: unknown, field: string): string => (typeof value === "string" && isIP(value) !== 0 ? value : refuse(field, "is not an address"));
function uuid(value: unknown, field: string): string {
  return typeof value === "string" && UUID.test(value) ? value.toLowerCase() : refuse(field, "is not an id");
}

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
  if (!isTime(p.occurred_at)) refuse("occurred_at", "is not a time with an offset");
  if (typeof p.action !== "string" || !ACTION.test(p.action)) refuse("action", "is not an action code");
  const values = [
    uuid(envelope.event_id, "event_id"), p.occurred_at, uuid(p.actor_id, "actor_id"), optional(role, p.role, "role"), p.action,
    optional(target, p.target_resource_id, "target_resource_id"), optional(address, p.ip_address, "ip_address"), code(p.status, "status"),
    optional(code, p.justification, "justification"), optional(uuid, p.correction_of_audit_id, "correction_of_audit_id"),
    optional(uuid, p.config_version_id, "config_version_id"), optional(uuid, p.correlation_event_id, "correlation_event_id"),
    snapshotOf(p.snapshot, p.justification),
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
