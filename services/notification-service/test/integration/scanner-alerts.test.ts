/** Synthetic scanner events: nothing here proves a real scanner, provider or delivery. */
import { strict as assert } from "assert";
import { randomUUID } from "crypto";
import { readFileSync } from "fs";
import { join } from "path";
import { test } from "../harness";
import { listIncidents } from "../../src/admin/monitoring";
import { previewTemplate } from "../../src/admin/templates";
import { escalateUnacknowledged, sendDueReminders } from "../../src/alerts/incidents";
import { applyScannerAlert, parseScannerAlert, sendScannerReminders } from "../../src/alerts/scanner";
import { query } from "../../src/infra/db";

const STARTED = new Date(Date.now() - 2 * 3_600_000).toISOString();
const event = (eventType: string, incident: string, extra: Record<string, unknown> = {}) => ({
  event_id: randomUUID(), event_type: `identity.malware_scan_${eventType}`, schema_version: 1,
  payload: {
    incident_id: incident, affected_service: "identity-service", incident_started_at: STARTED,
    observed_at: STARTED, recovered_at: new Date().toISOString(), pending_files: 3, cause: "unreachable", ...extra,
  },
});
const apply = (envelope: unknown) => applyScannerAlert(parseScannerAlert(envelope));
const records = () => query<{ channel: string; event_type: string; status: string; failure_code: string | null; body: string }>(
  "SELECT channel, event_type, status, failure_code, body FROM notification_record ORDER BY created_at, channel",
);

async function reset(): Promise<void> {
  await query(`TRUNCATE in_app_inbox_item, delivery_attempt, notification_record, incident, event_inbox, alert_route,
    recipient_group_member, recipient_group, operational_contact, communication_audit, notification_template CASCADE`);
  await query(
    `INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body, published_at)
     SELECT k, c, 'fa-IR', 1, 'active', CASE WHEN c = 'sms' THEN NULL ELSE k END,
            k || CASE WHEN k LIKE '%recovered' THEN ' {{recovered_at}}' ELSE ' {{started_at}}' END, now()
       FROM unnest($1::text[]) AS k CROSS JOIN unnest(ARRAY['in_app', 'sms', 'email']) AS c`,
    [["unreachable", "outdated"].map((c) => `identity.malware_scan_disrupted.${c}`).concat("identity.malware_scan_recovered")],
  );
}

test("scanner alerts: the owner's texts are accepted by the preview", () => {
  const sql = readFileSync(join(__dirname, "../../flyway/sql/V31__malware_scan_alerts.sql"), "utf8");
  const rows = [...sql.matchAll(/\('(identity\.[a-z_.]+)', '([^']+)',\s*'([^']+)'\)/g)];
  assert.equal(rows.length, 3);
  for (const [, key, subject, body] of rows) {
    const shown = previewTemplate(key, subject, body);
    assert.doesNotMatch(shown.body, /\{|\}/);
    assert.ok(shown.body.startsWith("همسو: "));
  }
});

test("scanner alerts: once per incident and cause, one reminder, one recovery; no recipient is a visible failure", async () => {
  await reset();
  const incident = randomUUID();
  assert.equal(await apply(event("disrupted", incident)), "notified");
  assert.equal(await apply(event("disrupted", incident)), "duplicate");
  let rows = await records();
  assert.deepEqual(rows.filter((r) => r.channel !== "in_app").map((r) => [r.status, r.failure_code]),
    [["failed", "NO_RECIPIENT"], ["failed", "NO_RECIPIENT"]]);
  assert.equal(rows.find((r) => r.channel === "in_app")!.status, "delivered");

  assert.equal(await apply(event("disrupted", incident, { cause: "outdated", pending_files: 5 })), "notified");
  const listed = (await listIncidents()) as { kind: string; cause: string; pendingFiles: number; undelivered: number }[];
  assert.deepEqual([listed[0].kind, listed[0].cause, listed[0].pendingFiles, listed[0].undelivered], ["malware_scan", "outdated", 5, 4]);

  // The reminders and stages of the synchronization alerts leave a scanner incident alone.
  assert.deepEqual([await sendDueReminders(), await escalateUnacknowledged()], [0, 0]);
  assert.deepEqual([await sendScannerReminders(), await sendScannerReminders()], [1, 0]);

  assert.equal(await apply(event("recovered", incident)), "notified");
  assert.equal(await apply(event("recovered", incident)), "superseded");
  assert.equal(await apply(event("disrupted", incident)), "superseded");
  rows = await records();
  assert.equal(rows.filter((r) => r.channel === "in_app").length, 4);
  assert.match(rows.filter((r) => r.channel === "in_app")[3].body, /recovered/);

  await assert.rejects(async () => apply(event("disrupted", randomUUID(), { cause: "other" })));
  await assert.rejects(async () => apply(event("disrupted", randomUUID(), { pending_files: -1 })));
});
