/** Synthetic alert events in the shape of the payload version 2 contract. */
import { randomUUID } from "crypto";
import { SYNC_EVENTS, type SyncEventType } from "../src/alerts/contract";
import { query } from "../src/infra/db";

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
      restricted_operations: eventType === "config.sync_blocked" && service === "opportunity-service"
        ? ["opportunity.publication", "competition.activation"] : [],
      ...overrides,
    } as Record<string, unknown>,
  };
}

/** Synthetic approved texts for every channel: independent of the seeded drafts. */
export async function resetTemplates(): Promise<void> {
  await query("TRUNCATE notification_template");
  await query(
    `INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body, published_by, published_at)
     SELECT k, c, 'fa-IR', 1, 'active', CASE WHEN c = 'sms' THEN NULL ELSE 'synthetic' END,
            'synthetic {{service_name}} {{version_no}} '
              || CASE WHEN k = 'config.sync_recovered' THEN '{{recovered_at}}' ELSE '{{started_at}}' END, gen_random_uuid(), now()
       FROM unnest($1::text[]) AS k CROSS JOIN unnest(ARRAY['in_app', 'email', 'sms']) AS c`,
    [[...SYNC_EVENTS, "config.sync_reminder", "config.sync_blocked.unrestricted",
      "config.sync_blocked.publication", "config.sync_blocked.activation"]],
  );
  await query(
    `INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body, published_by, published_at)
     SELECT 'contact.verification', c, 'fa-IR', 1, 'active', CASE WHEN c = 'sms' THEN NULL ELSE 'synthetic' END,
            'synthetic {{code}}', gen_random_uuid(), now()
       FROM unnest(ARRAY['email', 'sms']) AS c`,
  );
}
