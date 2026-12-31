/** Synthetic providers and synthetic contacts: nothing here proves real delivery. */
import { strict as assert } from "assert";
import { randomBytes, randomUUID } from "crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { test } from "../harness";
import { resetTemplates, syncEnvelope } from "../fixtures";
import { query, withTransaction } from "../../src/infra/db";
import { parseSyncAlert, SYNC_EVENTS } from "../../src/alerts/contract";
import { applySyncAlert, escalateUnacknowledged } from "../../src/alerts/incidents";
import { acknowledgeIncident } from "../../src/admin/monitoring";
import * as registry from "../../src/contacts/registry";
import { dispatchDue, MAX_ATTEMPTS } from "../../src/delivery/dispatcher";
import type { ChannelProvider, OutboundMessage, SendResult } from "../../src/delivery/providers";

const operator = randomUUID();
const apply = (envelope: unknown) => applySyncAlert(parseSyncAlert(envelope));

function fake(result: SendResult | (() => Promise<SendResult>)) {
  const sent: OutboundMessage[] = [];
  const provider: ChannelProvider = {
    name: "fake",
    send: async (message) => {
      sent.push(message);
      return typeof result === "function" ? result() : result;
    },
  };
  return { sent, provider };
}
const accepted: SendResult = { outcome: "accepted", providerMessageId: "m1" };

async function reset(): Promise<void> {
  const path = join(mkdtempSync(join(tmpdir(), "keys-")), "contact-keys.json");
  const key = () => randomBytes(32).toString("base64");
  writeFileSync(path, JSON.stringify({ active: "v1", keys: { v1: key() }, index: key() }));
  process.env.CONTACT_KEYS_FILE = path;
  process.env.NOTIFICATION_EMAIL_ENABLED = "true";
  await query(`TRUNCATE in_app_inbox_item, delivery_attempt, notification_record, incident, event_inbox, alert_route,
    recipient_group_member, recipient_group, operational_contact, communication_audit CASCADE`);
  await resetTemplates();
}

/** One verified contact routed on both channels for all three events. */
async function routedContact(phone = "+989120000001", verified = true): Promise<string> {
  const contactId = await registry.createContact(operator, { label: "on call", phone, email: "oncall@example.com" });
  if (verified) {
    await query("UPDATE operational_contact SET phone_verified_at = now(), email_verified_at = now()");
  }
  const groupId = await registry.createGroup(operator, "operations");
  await registry.setMembership(operator, groupId, contactId, true);
  for (const eventType of SYNC_EVENTS.filter((e) => e !== "config.sync_recovered")) {
    for (const channel of ["sms", "email"] as const) {
      await registry.setRoute(operator, { eventType, groupId, channel, enabled: true });
    }
  }
  return contactId;
}

const records = (where = "TRUE") => query<{ channel: string; status: string; failure_code: string | null; event_type: string }>(
  `SELECT channel, status, failure_code, event_type FROM notification_record WHERE ${where} ORDER BY created_at, channel`,
);
const makeDue = () => query("UPDATE notification_record SET next_attempt_at = clock_timestamp() WHERE status = 'pending'");

test("without recipients the in-app notice exists and SMS and email fail visibly", async () => {
  await reset();
  assert.equal(await apply(syncEnvelope("config.sync_stale")), "notified");
  assert.deepEqual(
    (await records()).map((r) => [r.channel, r.status, r.failure_code]).sort(),
    [["email", "failed", "NO_RECIPIENT"], ["in_app", "delivered", null], ["sms", "failed", "NO_RECIPIENT"]],
  );
});

test("redelivery and concurrent consumers make one notification per channel", async () => {
  await reset();
  await routedContact();
  const envelope = syncEnvelope("config.sync_stale");
  const results = await Promise.all([apply(envelope), apply(envelope), apply(syncEnvelope("config.sync_stale"))]);
  assert.equal(results.filter((r) => r === "notified").length, 1);
  assert.equal((await records()).length, 3);
});

test("order is by content: a recovery first silences the late alerts of its incident only", async () => {
  await reset();
  const later = "2027-01-10T11:00:00.000Z";
  await apply(syncEnvelope("config.sync_stale", {}, later));
  assert.equal(await apply(syncEnvelope("config.sync_recovered")), "notified");
  assert.equal(await apply(syncEnvelope("config.sync_stale")), "superseded");
  assert.equal(await apply(syncEnvelope("config.sync_blocked")), "superseded");
  const open = await query<{ started_at: Date }>("SELECT started_at FROM incident WHERE recovered_at IS NULL");
  assert.deepEqual(open.map((i) => i.started_at.toISOString()), [later]);
});

test("a stale alert after blocked is superseded; the two services are independent", async () => {
  await reset();
  assert.equal(await apply(syncEnvelope("config.sync_blocked")), "notified");
  assert.equal(await apply(syncEnvelope("config.sync_stale")), "superseded");
  assert.equal(await apply(syncEnvelope("config.sync_stale", { affected_service: "opportunity-service" })), "notified");
});

test("email is off unless switched on: its records are not claimed and use no attempt", async () => {
  await reset();
  await routedContact();
  await apply(syncEnvelope("config.sync_stale"));
  const sms = fake(accepted);
  const email = fake(accepted);
  const providers = { sms: sms.provider, email: email.provider };
  const emailRow = () => query<{ status: string; attempt_count: number }>(
    "SELECT status, attempt_count FROM notification_record WHERE channel = 'email'",
  );
  delete process.env.NOTIFICATION_EMAIL_ENABLED;
  try {
    await dispatchDue(providers);
    assert.equal(sms.sent.length, 1);
    assert.equal(email.sent.length, 0);
    assert.deepEqual(await emailRow(), [{ status: "pending", attempt_count: 0 }]);
  } finally {
    process.env.NOTIFICATION_EMAIL_ENABLED = "true";
  }
  await dispatchDue(providers);
  assert.equal(email.sent.length, 1);
});

test("SMS switched off: its records are not claimed and use no attempt; email still goes", async () => {
  await reset();
  await routedContact();
  await apply(syncEnvelope("config.sync_stale"));
  const sms = fake(accepted);
  const email = fake(accepted);
  await dispatchDue({ sms: { ...sms.provider, enabled: () => false }, email: email.provider });
  assert.deepEqual([sms.sent.length, email.sent.length], [0, 1]);
  assert.deepEqual(
    await query("SELECT status, attempt_count FROM notification_record WHERE channel = 'sms'"),
    [{ status: "pending", attempt_count: 0 }],
  );
});

test("acceptance is recorded as accepted, not delivered, and is sent once", async () => {
  await reset();
  await routedContact();
  await apply(syncEnvelope("config.sync_stale"));
  const sms = fake(accepted);
  const email = fake(accepted);
  await Promise.all([
    dispatchDue({ sms: sms.provider, email: email.provider }),
    dispatchDue({ sms: sms.provider, email: email.provider }),
  ]);
  assert.equal(sms.sent.length, 1);
  assert.equal(email.sent.length, 1);
  assert.equal(sms.sent[0].to, "+989120000001");
  assert.deepEqual((await records("channel <> 'in_app'")).map((r) => r.status), ["accepted", "accepted"]);
});

test("a refusal is retried up to five attempts, then failed", async () => {
  await reset();
  await routedContact();
  await apply(syncEnvelope("config.sync_stale"));
  const refuse = fake({ outcome: "refused", errorCode: "NOPE" });
  for (let i = 0; i < MAX_ATTEMPTS + 2; i++) {
    await dispatchDue({ sms: refuse.provider, email: refuse.provider });
    await makeDue();
  }
  assert.equal(refuse.sent.length, MAX_ATTEMPTS * 2);
  assert.deepEqual((await records("channel = 'sms'")).map((r) => [r.status, r.failure_code]), [["failed", "NOPE"]]);
});

test("an unknown outcome or a thrown adapter is never resent", async () => {
  await reset();
  await routedContact();
  await apply(syncEnvelope("config.sync_stale"));
  const sms = fake({ outcome: "unknown", errorCode: "TIMEOUT" });
  const email = fake(async () => { throw new Error("broken"); });
  await dispatchDue({ sms: sms.provider, email: email.provider });
  await makeDue();
  await dispatchDue({ sms: sms.provider, email: email.provider });
  assert.equal(sms.sent.length, 1);
  assert.equal(email.sent.length, 1);
  assert.deepEqual((await records("channel <> 'in_app'")).map((r) => r.status), ["unknown", "unknown"]);
});

test("a send interrupted by a restart becomes unknown; an expired record is not sent", async () => {
  await reset();
  await routedContact();
  await apply(syncEnvelope("config.sync_stale"));
  await query(`UPDATE notification_record SET status = 'sending', attempt_count = 1,
    claimed_at = now() - interval '1 hour', claimed_provider = 'finnotech' WHERE channel = 'sms'`);
  await query("UPDATE notification_record SET expires_at = now() WHERE channel = 'email'");
  const any = fake(accepted);
  await dispatchDue({ sms: any.provider, email: any.provider });
  assert.equal(any.sent.length, 0);
  assert.deepEqual(
    (await records("channel <> 'in_app'")).map((r) => [r.channel, r.status]).sort(),
    [["email", "expired"], ["sms", "unknown"]],
  );
  assert.deepEqual(await query("SELECT provider FROM delivery_attempt WHERE error_code = 'INTERRUPTED'"), [{ provider: "finnotech" }]);
  // A claim names the provider it was made for.
  await query("UPDATE notification_record SET status = 'pending', expires_at = now() + interval '1 hour' WHERE channel = 'email'");
  await dispatchDue({ sms: any.provider, email: any.provider });
  assert.deepEqual(await query("SELECT claimed_provider AS provider FROM notification_record WHERE channel = 'email'"), [{ provider: "fake" }]);
});

test("unverified, deactivated and international contacts are not sent to", async () => {
  await reset();
  await routedContact("+989120000001", false);
  await apply(syncEnvelope("config.sync_stale"));
  assert.deepEqual((await records("channel <> 'in_app'")).map((r) => r.failure_code), ["CONTACT_UNVERIFIED", "CONTACT_UNVERIFIED"]);

  await reset();
  const contactId = await routedContact("+447911123456");
  await apply(syncEnvelope("config.sync_stale"));
  const any = fake(accepted);
  await dispatchDue({ sms: any.provider, email: fake(accepted).provider });
  assert.equal(any.sent.length, 0);
  assert.deepEqual((await records("channel = 'sms'")).map((r) => r.failure_code), ["INTERNATIONAL_SMS_DISABLED"]);
  await registry.setContactActive(operator, contactId, false, 1);
  await apply(syncEnvelope("config.sync_blocked"));
  assert.ok((await records("event_type = 'config.sync_blocked' AND channel <> 'in_app'")).every((r) => r.failure_code === "NO_RECIPIENT"));
});

test("registry: no plaintext, masked listing, duplicates refused, audit without values and immutable", async () => {
  await reset();
  await registry.createContact(operator, { label: "a", phone: "09120000001" });
  await assert.rejects(registry.createContact(operator, { label: "b", phone: "+98 912 000 0001" }), /already exists/);
  const stored = JSON.stringify(await query("SELECT * FROM operational_contact"))
    + JSON.stringify(await query("SELECT * FROM communication_audit"));
  assert.ok(!stored.includes("9120000001"));
  assert.equal((await registry.listContacts())[0].phone, "+98******001");
  await assert.rejects(query("DELETE FROM communication_audit"), /append-only/);
  delete process.env.CONTACT_KEYS_FILE;
  await assert.rejects(registry.createContact(operator, { label: "c", phone: "09120000002" }), /cannot be stored/);
});

test("an unacknowledged critical alert is sent again in stages until acknowledged or recovered", async () => {
  await reset();
  await routedContact();
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const blocked = syncEnvelope("config.sync_blocked", { affected_service: "opportunity-service", observed_at: ago(20) });
  const incidentId = blocked.payload.incident_id as string;
  await apply(blocked);
  const sent = () => records("event_type = 'config.sync_reminder' AND channel = 'sms'");

  assert.equal(await escalateUnacknowledged(), 1);
  assert.equal((await sent()).length, 1);
  assert.equal(await escalateUnacknowledged(), 0, "the next stage is not due");
  await query("UPDATE incident SET blocked_at = $1, escalated_at = $2", [ago(40), ago(20)]);
  assert.equal(await escalateUnacknowledged(), 1);
  assert.equal((await sent()).length, 2);

  await acknowledgeIncident(operator, incidentId);
  await acknowledgeIncident(operator, incidentId);
  await query("UPDATE incident SET blocked_at = $1, escalated_at = $2", [ago(90), ago(40)]);
  assert.equal(await escalateUnacknowledged(), 0);
  assert.equal((await query("SELECT 1 FROM communication_audit WHERE action = 'incident.acknowledge'")).length, 1);
  await assert.rejects(acknowledgeIncident(operator, "config-sync:none"), /Unknown incident/);
});

test("the approved subjects replace seeded drafts only; an operator's draft keeps its writer and subject", async () => {
  await query("TRUNCATE notification_template");
  await query(
    `INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body, editors)
     VALUES ('config.sync_stale', 'email', 'fa-IR', 1, 'draft', 'seeded', 'text', '{}'),
            ('config.sync_recovered', 'email', 'fa-IR', 1, 'draft', 'custom', 'text', ARRAY[$1::uuid])`,
    [operator],
  );
  const sql = readFileSync(join(__dirname, "../../flyway/sql/V28__alert_escalation.sql"), "utf8");
  await withTransaction(async (db) => { await db.query(sql.slice(sql.indexOf("CREATE TEMPORARY TABLE"))); });
  const drafts = await query<{ template_key: string; version: number; subject: string }>(
    "SELECT template_key, version, subject FROM notification_template WHERE status = 'draft' ORDER BY template_key",
  );
  assert.deepEqual(drafts.map((d) => [d.template_key, d.version, d.subject]), [
    ["config.sync_recovered", 1, "custom"],
    ["config.sync_stale", 2, "هشدار: همگام‌سازی پیکربندی متوقف شده است"],
  ]);
});
