/** Synthetic alert events in the shape of the payload version 2 contract. */
import { randomUUID } from "crypto";
import type { SyncEventType } from "../src/alerts/contract";

export function syncEnvelope(
  eventType: SyncEventType,
  overrides: Record<string, unknown> = {},
  startedAt = "2027-01-10T10:05:20.000Z",
) {
  const service = (overrides.affected_service as string) ?? "competition-service";
  const incidentId = `config-sync:${service}:${startedAt}`;
  const recovered = eventType === "config.sync_recovered";
  return {
    event_id: randomUUID(),
    event_type: eventType,
    schema_version: 2,
    actor_id: "system",
    payload: {
      incident_id: incidentId,
      dedupe_key: `${incidentId}:${eventType}`,
      affected_service: service,
      applied_version_no: 7,
      applied_config_version_id: null,
      incident_started_at: startedAt,
      observed_at: startedAt,
      failure_started_at: recovered ? null : "2027-01-10T10:00:00.000Z",
      recovered_at: recovered ? "2027-01-10T10:21:40.000Z" : null,
      ...overrides,
    } as Record<string, unknown>,
  };
}
