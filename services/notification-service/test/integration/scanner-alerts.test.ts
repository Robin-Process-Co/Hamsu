/** Synthetic scanner events: nothing here proves a real scanner, provider or delivery. */
import { strict as assert } from "assert";
import { randomBytes, randomUUID } from "crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { test } from "../harness";
import { listIncidents } from "../../src/admin/monitoring";
import { previewTemplate } from "../../src/admin/templates";
import { escalateUnacknowledged, sendDueReminders } from "../../src/alerts/incidents";
import { applyScannerAlert, parseScannerAlert, sendScannerReminders } from "../../src/alerts/scanner";
import * as registry from "../../src/contacts/registry";
import { dispatchDue } from "../../src/delivery/dispatcher";
import type { ChannelProvider } from "../../src/delivery/providers";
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
  const sql = readFileSync(join(__dirname, "../../flyway/sql/V32__malware_scan_alerts.sql"), "utf8");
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
  const listed = (await listIncidents()) as { kind: string; cause: string; pendingFiles: number; pendingFilesPartial: boolean; undelivered: number }[];
  assert.deepEqual([listed[0].kind, listed[0].cause, listed[0].pendingFiles, listed[0].undelivered], ["malware_scan", "outdated", 5, 4]);
  // An event without the flag counts as partial; the latest event decides, also without a new notice.
  assert.equal(listed[0].pendingFilesPartial, true);
  assert.equal(await apply(event("disrupted", incident, { cause: "outdated", pending_files: 7, pending_files_partial: false })), "duplicate");
  const [complete] = (await listIncidents()) as { pendingFiles: number; pendingFilesPartial: boolean }[];
  assert.deepEqual([complete.pendingFiles, complete.pendingFilesPartial], [7, false]);

  // The reminders and stages of the synchronization alerts leave a scanner incident alone.
  assert.deepEqual([await sendDueReminders(), await escalateUnacknowledged()], [0, 0]);
  assert.deepEqual([await sendScannerReminders(), await sendScannerReminders()], [1, 0]);

  assert.equal(await apply(event("recovered", incident)), "notified");
  assert.equal(await apply(event("recovered", incident)), "superseded");
  assert.equal(await apply(event("disrupted", incident)), "superseded");
  rows = await records();
  assert.equal(rows.filter((r) => r.channel === "in_app").length, 4);
  assert.match(rows.filter((r) => r.channel === "in_app")[3].body, /recovered/);

  // A recovery that overtook its disruption tells nobody and records no false failure.
  const overtaken = randomUUID();
  const before = (await records()).length;
  assert.deepEqual([await apply(event("recovered", overtaken)), await apply(event("disrupted", overtaken))], ["superseded", "superseded"]);
  assert.equal((await records()).length, before);
  await assert.rejects(async () => apply(event("disrupted", randomUUID(), { cause: "other" })));
  await assert.rejects(async () => apply(event("disrupted", randomUUID(), { pending_files: -1 })));
  await assert.rejects(async () => apply(event("disrupted", randomUUID(), { pending_files_partial: "no" })));
});

test("scanner alerts: configured recipients, a failed delivery is shown as failed, the recovery reaches them", async () => {
  await reset();
  const operator = randomUUID();
  const keys = join(mkdtempSync(join(tmpdir(), "keys-")), "contact-keys.json");
  const key = () => randomBytes(32).toString("base64");
  writeFileSync(keys, JSON.stringify({ active: "v1", keys: { v1: key() }, index: key() }));
  process.env.CONTACT_KEYS_FILE = keys;
  process.env.NOTIFICATION_EMAIL_ENABLED = "true";
  const contactId = await registry.createContact(operator, { label: "on call", email: "oncall@example.com" });
  const groupId = await registry.createGroup(operator, "scanner-on-call");
  await registry.setMembership(operator, groupId, contactId, true);
  await registry.setRoute(operator, { eventType: "identity.malware_scan_disrupted", groupId, channel: "email", enabled: true });
  const reachable = async () => ((await registry.listRoutes()) as { reachable: boolean }[]).map((r) => r.reachable);
  assert.deepEqual(await reachable(), [false]);
  await query("UPDATE operational_contact SET email_verified_at = now()");
  assert.deepEqual(await reachable(), [true]);

  const refusing: ChannelProvider = { name: "fake", send: async () => ({ outcome: "refused", errorCode: "REFUSED" }) };
  const incident = randomUUID();
  await apply(event("disrupted", incident));
  await dispatchDue({ sms: refusing, email: refusing });
  const emails = async () => (await records()).filter((r) => r.channel === "email");
  assert.notEqual((await emails())[0].status, "delivered");
  assert.notEqual((await emails())[0].status, "accepted");
  const listed = async () => ((await listIncidents()) as { undelivered: number; pending: number }[])[0];
  assert.equal((await listed()).undelivered + (await listed()).pending, 2); // the e-mail and the unrouted SMS

  assert.equal(await apply(event("recovered", incident)), "notified");
  assert.deepEqual((await emails()).map((r) => [r.event_type, r.status]).at(-1), ["identity.malware_scan_recovered", "pending"]);
});
