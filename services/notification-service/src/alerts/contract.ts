/**
 * Configuration synchronization alert events, payload version 2. The contract is owned by
 * the configuration platform (proposals/CFG-operational-configuration.md §14); this file
 * only validates what it consumes.
 */
export const SYNC_EVENTS = ["config.sync_stale", "config.sync_blocked", "config.sync_recovered"] as const;
export type SyncEventType = (typeof SYNC_EVENTS)[number];

const SERVICES = ["opportunity-service", "competition-service"];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type SyncAlert = {
  eventId: string;
  eventType: SyncEventType;
  incidentId: string;
  dedupeKey: string;
  affectedService: string;
  appliedVersionNo: number;
  appliedConfigVersionId: string | null;
  incidentStartedAt: Date;
  observedAt: Date;
  failureStartedAt: Date | null;
  recoveredAt: Date | null;
  /** What the sending service refuses now; null when unknown: no list, or an invalid one. */
  restrictedOperations: string[] | null;
  /** The list is invalid, repeats itself, denies `restriction_active`, or contradicts the contract. */
  restrictionUnclear: boolean;
};

/** A message that can never be processed. It is dead-lettered, not retried. */
export class ContractViolation extends Error {}

function fail(field: string): never {
  throw new ContractViolation(`Invalid synchronization alert: ${field}`);
}

const time = (value: unknown, field: string): Date => {
  const date = typeof value === "string" ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : fail(field);
};
const optionalTime = (value: unknown, field: string) => (value === null ? null : time(value, field));

const OPERATIONS = ["opportunity.publication", "competition.activation"];

/**
 * A bad restriction field never costs the incident: the event is kept and the status is
 * unknown, so no text can claim a stop.
 */
const operations = (value: unknown): string[] | null =>
  Array.isArray(value) && value.every((v) => OPERATIONS.includes(v)) ? value : null;

/** CFG §14.4 rule 9, and §14.3: competition-service refuses nothing. */
function unclear(service: string, list: unknown, active: unknown): boolean {
  if (list === undefined) return false;
  const known = operations(list);
  if (!known) return true;
  return new Set(known).size !== known.length
    || (typeof active === "boolean" && active !== known.length > 0)
    || (service === "competition-service" && known.length > 0);
}

/** Unknown fields are ignored, so the publisher can add fields without breaking delivery. */
export function parseSyncAlert(envelope: unknown): SyncAlert {
  const e = (envelope ?? {}) as Record<string, unknown>;
  const p = (e.payload ?? {}) as Record<string, unknown>;
  const eventType = e.event_type as SyncEventType;
  if (!SYNC_EVENTS.includes(eventType)) fail("event_type");
  if (e.schema_version !== 2) fail("schema_version");
  if (typeof e.event_id !== "string" || !UUID_RE.test(e.event_id)) fail("event_id");
  const affectedService = p.affected_service as string;
  if (!SERVICES.includes(affectedService)) fail("affected_service");
  const incidentId = p.incident_id as string;
  if (typeof incidentId !== "string" || incidentId.length > 200 || !incidentId.startsWith(`config-sync:${affectedService}:`)) {
    fail("incident_id");
  }
  if (p.dedupe_key !== `${incidentId}:${eventType}`) fail("dedupe_key");
  if (!Number.isInteger(p.applied_version_no) || (p.applied_version_no as number) < 0) fail("applied_version_no");
  const versionId = p.applied_config_version_id;
  if (versionId !== null && (typeof versionId !== "string" || !UUID_RE.test(versionId))) fail("applied_config_version_id");
  const recoveredAt = eventType === "config.sync_recovered" ? time(p.recovered_at, "recovered_at") : null;
  return {
    eventId: e.event_id as string,
    eventType,
    incidentId,
    dedupeKey: p.dedupe_key as string,
    affectedService,
    appliedVersionNo: p.applied_version_no as number,
    appliedConfigVersionId: versionId as string | null,
    incidentStartedAt: time(p.incident_started_at, "incident_started_at"),
    observedAt: time(p.observed_at, "observed_at"),
    failureStartedAt: optionalTime(p.failure_started_at, "failure_started_at"),
    recoveredAt,
    restrictedOperations: operations(p.restricted_operations),
    restrictionUnclear: unclear(affectedService, p.restricted_operations, p.restriction_active),
  };
}
