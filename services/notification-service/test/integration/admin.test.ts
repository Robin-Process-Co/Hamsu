import { strict as assert } from "assert";
import { randomUUID } from "crypto";
import { test } from "../harness";
import { syncEnvelope } from "../fixtures";
import { query } from "../../src/infra/db";
import { parseSyncAlert } from "../../src/alerts/contract";
import { applySyncAlert } from "../../src/alerts/incidents";
import { publishDraft, saveDraft } from "../../src/admin/templates";
import { listDeliveries, listIncidents } from "../../src/admin/monitoring";

const author = randomUUID();
const publisher = randomUUID();
const ref = { templateKey: "config.sync_stale", channel: "sms" as const };

async function reset(): Promise<void> {
  await query(`TRUNCATE in_app_inbox_item, delivery_attempt, notification_record, incident, event_inbox, alert_route,
    recipient_group_member, recipient_group, operational_contact, communication_audit`);
  await query("DELETE FROM notification_template WHERE version > 1");
  await query("UPDATE notification_template SET status = 'active' WHERE version = 1");
}

test("templates: unknown variables refused, the author cannot publish, records keep their version", async () => {
  await reset();
  await assert.rejects(saveDraft(author, { ...ref, body: "{{phone}}" }), /variable/);
  await applySyncAlert(parseSyncAlert(syncEnvelope("config.sync_stale")));
  const version = await saveDraft(author, { ...ref, body: "تازه {{version_no}}" });
  await assert.rejects(publishDraft(author, ref, version), /author/);
  await publishDraft(publisher, ref, version);
  await assert.rejects(publishDraft(publisher, ref, version), /no longer exists/);
  await applySyncAlert(parseSyncAlert(syncEnvelope("config.sync_stale", {}, "2027-01-11T08:00:00.000Z")));
  const sms = await listDeliveries({ status: "failed" }) as { channel: string; templateVersion: number }[];
  assert.deepEqual(sms.filter((r) => r.channel === "sms").map((r) => r.templateVersion), [2, 1]);
});

test("incident list counts what did not reach anyone", async () => {
  await reset();
  await applySyncAlert(parseSyncAlert(syncEnvelope("config.sync_stale")));
  const [incident] = await listIncidents({ openOnly: true }) as { undelivered: number; pending: number }[];
  assert.equal(incident.undelivered, 2);
  assert.equal(incident.pending, 0);
  await assert.rejects(listIncidents({ limit: 1000 }), /limit/);
});
