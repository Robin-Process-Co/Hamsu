/** SIMULATED: synthetic adapters and contacts. No provider is called and nothing is delivered. */
import { strict as assert } from "assert";
import { randomBytes, randomUUID } from "crypto";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { test } from "../harness";
import { resetTemplates, syncEnvelope } from "../fixtures";
import { query } from "../../src/infra/db";
import { parseSyncAlert } from "../../src/alerts/contract";
import { applySyncAlert } from "../../src/alerts/incidents";
import * as registry from "../../src/contacts/registry";
import { sendAccessCode } from "../../src/delivery/access-code";
import { dispatchDue } from "../../src/delivery/dispatcher";
import { finnotechSms } from "../../src/delivery/finnotech";
import { magfaSms } from "../../src/delivery/magfa";
import { codeSmsAdapter, fallbackSms, failoverSetting, reconcileSms, setFailover, updateProvider } from "../../src/delivery/sms-providers";
import type { ChannelProvider, DeliveryReport, SendResult } from "../../src/delivery/providers";

const operator = randomUUID();
const accepted: SendResult = { outcome: "accepted", providerMessageId: "m1" };
const refused: SendResult = { outcome: "refused", errorCode: "SYNTHETIC_REFUSED" };
const unknown: SendResult = { outcome: "unknown", errorCode: "SYNTHETIC_NO_ANSWER" };

function fake(name: string, result: SendResult, report: DeliveryReport["state"] = "unknown") {
  const sent: string[] = [];
  const provider = {
    name,
    enabled: () => true,
    hasCredentials: () => true,
    send: async ({ messageKey }: { messageKey: string }) => { sent.push(messageKey); return result; },
    report: async () => ({ state: report }),
  };
  return { sent, provider: provider satisfies ChannelProvider };
}

const settings = () => query(`TRUNCATE sms_access_code_send;
  -- One default at a time: the unique index is checked row by row.
  UPDATE sms_provider SET enabled = FALSE, is_default = FALSE, sender = NULL, row_version = 1;
  UPDATE sms_provider SET is_default = TRUE WHERE provider_key = 'magfa';
  UPDATE sms_failover SET enabled = FALSE, row_version = 1`);

/** One routed contact and one open alert, whose SMS waits to be sent. */
async function queued(): Promise<void> {
  const path = join(mkdtempSync(join(tmpdir(), "keys-")), "contact-keys.json");
  const key = () => randomBytes(32).toString("base64");
  writeFileSync(path, JSON.stringify({ active: "v1", keys: { v1: key() }, index: key() }));
  process.env.CONTACT_KEYS_FILE = path;
  delete process.env.NOTIFICATION_EMAIL_ENABLED;
  await query(`TRUNCATE in_app_inbox_item, delivery_attempt, notification_record, incident, event_inbox, alert_route,
    recipient_group_member, recipient_group, operational_contact, communication_audit CASCADE`);
  await resetTemplates();
  const contactId = await registry.createContact(operator, { label: "on call", phone: "+989120000001" });
  await query("UPDATE operational_contact SET phone_verified_at = now()");
  const groupId = await registry.createGroup(operator, "operations");
  await registry.setMembership(operator, groupId, contactId, true);
  await registry.setRoute(operator, { eventType: "config.sync_stale", groupId, channel: "sms", enabled: true });
  await applySyncAlert(parseSyncAlert(syncEnvelope("config.sync_stale")));
}

const sms = async () => (await query<{ status: string; to: string | null; reason: string | null }>(
  "SELECT status, failover_to AS to, failover_reason AS reason FROM notification_record WHERE channel = 'sms'",
))[0];
const attempts = () => query<{ provider: string; outcome: string }>(
  "SELECT provider, outcome FROM delivery_attempt ORDER BY attempt_no",
);

test("sms failover: off until turned on, and only a second provider that can send is used", async () => {
  await settings();
  const both = { finnotech: fake("finnotech", accepted).provider };
  await updateProvider(operator, "finnotech", { enabled: true, isDefault: false, sender: "200000", version: 1 });
  assert.equal(await fallbackSms(both), null);
  await assert.rejects(setFailover(operator, { enabled: true, version: 9 }), (e: { code?: string }) => e.code === "VERSION_CONFLICT");
  await setFailover(operator, { enabled: true, version: 1 });
  assert.deepEqual(await failoverSetting(), { enabled: true, version: 2 });
  assert.equal((await fallbackSms(both))?.name, "finnotech");
  assert.equal(await fallbackSms({ finnotech: { ...both.finnotech, hasCredentials: () => false } }), null);
  assert.equal(await fallbackSms({ finnotech: { ...both.finnotech, enabled: () => false } }), null);
});

test("sms failover: a definite refusal goes once to the second provider, an unknown outcome never does", async () => {
  await queued();
  const first = fake("magfa", refused);
  const second = fake("finnotech", accepted);
  const email = fake("email", accepted).provider;
  await dispatchDue({ sms: first.provider, email, smsFallback: second.provider });
  assert.deepEqual([first.sent.length, second.sent.length], [1, 1]);
  assert.deepEqual(await sms(), { status: "accepted", to: "finnotech", reason: "SYNTHETIC_REFUSED" });
  assert.deepEqual((await attempts()).map((a) => [a.provider, a.outcome]), [["magfa", "refused"], ["finnotech", "accepted"]]);

  await queued();
  const silent = fake("magfa", unknown);
  const spare = fake("finnotech", accepted);
  await dispatchDue({ sms: silent.provider, email, smsFallback: spare.provider });
  assert.deepEqual([silent.sent.length, spare.sent.length], [1, 0]);
  assert.deepEqual(await sms(), { status: "unknown", to: null, reason: null });
});

test("sms failover: a confirmed non-delivery is sent once more, a second one is not", async () => {
  await queued();
  const first = fake("magfa", accepted, "failed");
  const second = fake("finnotech", accepted, "failed");
  const providers = { sms: first.provider, email: fake("email", accepted).provider, smsFallback: second.provider };
  await dispatchDue(providers);
  await reconcileSms(first.provider, 50, 30_000, async () => second.provider);
  assert.deepEqual(await sms(), { status: "pending", to: "finnotech", reason: "NOT_DELIVERED" });
  await dispatchDue(providers);
  await reconcileSms(second.provider, 50, 30_000, async () => second.provider);
  await dispatchDue(providers);
  assert.deepEqual([first.sent.length, second.sent.length], [1, 1]);
  assert.equal((await sms()).status, "accepted");
});

test("sms failover: a message moved to the second provider never returns to the first", async () => {
  await queued();
  const first = fake("magfa", accepted, "failed");
  const second = fake("finnotech", accepted);
  const email = fake("email", accepted).provider;
  await dispatchDue({ sms: first.provider, email, smsFallback: second.provider });
  await reconcileSms(first.provider, 50, 30_000, async () => second.provider);
  // Failover is switched off, or the second provider lost its credentials.
  await dispatchDue({ sms: first.provider, email });
  assert.deepEqual([first.sent.length, second.sent.length], [1, 0]);
  assert.deepEqual(await sms(), { status: "pending", to: "finnotech", reason: "NOT_DELIVERED" });
});

test("sms failover: while it is off, codes stay on Magfa whatever the default is", async () => {
  await settings();
  await query("UPDATE sms_provider SET is_default = FALSE WHERE provider_key = 'magfa'");
  await query("UPDATE sms_provider SET is_default = TRUE WHERE provider_key = 'finnotech'");
  assert.equal(await codeSmsAdapter(), magfaSms);
  await setFailover(operator, { enabled: true, version: 1 });
  assert.equal(await codeSmsAdapter(), finnotechSms);
  await assert.rejects(setFailover(operator, { enabled: false }), (e: { code?: string }) => e.code === "VALIDATION_FAILED");
  await settings();
});

test("sms failover: a number the first provider refuses is not tried on the second", async () => {
  await queued();
  const first = fake("magfa", { outcome: "refused", errorCode: "MAGFA_1" });
  const second = fake("finnotech", accepted);
  await dispatchDue({ sms: first.provider, email: fake("email", accepted).provider, smsFallback: second.provider });
  assert.equal(second.sent.length, 0);
  assert.equal((await sms()).to, null);
});

test("sms failover: a code goes to the second provider only on a definite refusal, under the same key", async () => {
  await settings();
  process.env.NOTIFICATION_ACCESS_CODE_SMS_ENABLED = "true";
  try {
    await updateProvider(operator, "magfa", { enabled: false, isDefault: true, sender: "3000000000", version: 1 });
    const input = () => ({ message_key: randomUUID(), recipient: "09120000000", code: "918273" });
    const first = fake("magfa", refused);
    const second = fake("finnotech", accepted);
    const one = input();
    assert.equal((await sendAccessCode(one, first.provider, "access_code", async () => second.provider)).outcome, "accepted");
    assert.equal((await sendAccessCode(one, first.provider, "access_code", async () => second.provider)).outcome, "accepted");
    assert.deepEqual([first.sent, second.sent], [[one.message_key], [one.message_key]]);
    assert.deepEqual((await query("SELECT provider, failover_reason AS reason FROM sms_access_code_send"))[0],
      { provider: "finnotech", reason: "SYNTHETIC_REFUSED" });

    const silent = fake("magfa", unknown);
    const spare = fake("finnotech", accepted);
    assert.equal((await sendAccessCode(input(), silent.provider, "access_code", async () => spare.provider)).outcome, "unknown");
    assert.equal(spare.sent.length, 0);
  } finally {
    delete process.env.NOTIFICATION_ACCESS_CODE_SMS_ENABLED;
    await settings();
  }
});
