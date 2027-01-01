/** SIMULATED: synthetic adapters and contacts. No provider is called and nothing is delivered. */
import { strict as assert } from "assert";
import { randomBytes, randomUUID } from "crypto";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { test } from "../harness";
import { setAdminAuthority } from "../../src/admin/authority";
import { AdminController } from "../../src/http/admin.controller";
import { resetTemplates, syncEnvelope } from "../fixtures";
import { query } from "../../src/infra/db";
import { parseSyncAlert } from "../../src/alerts/contract";
import { applySyncAlert } from "../../src/alerts/incidents";
import * as registry from "../../src/contacts/registry";
import { sendAccessCode } from "../../src/delivery/access-code";
import { dispatchDue } from "../../src/delivery/dispatcher";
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
  await assert.rejects(setFailover(operator, { enabled: true, version: 9 }, both), (e: { code?: string }) => e.code === "VERSION_CONFLICT");
  // Not turned on while the second provider could not send, and nothing is changed by the refusal.
  await assert.rejects(setFailover(operator, { enabled: true, version: 1 }, { finnotech: { ...both.finnotech, enabled: () => false } }),
    (e: { code?: string }) => e.code === "SECOND_PROVIDER_NOT_READY");
  assert.deepEqual(await failoverSetting(), { enabled: false, version: 1 });
  await setFailover(operator, { enabled: true, version: 1 }, both);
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
  const magfa = fake("magfa", accepted).provider;
  const finnotech = fake("finnotech", accepted).provider;
  await updateProvider(operator, "magfa", { enabled: true, isDefault: false, sender: "3000000000", version: 1 });
  await query("UPDATE sms_provider SET sender = '200000' WHERE provider_key = 'finnotech'");
  await setFailover(operator, { enabled: true, version: 1 }, { magfa, finnotech });
  assert.equal(await codeSmsAdapter({ magfa, finnotech }), finnotech);
  // The default is switched off in the deployment: codes stay on Magfa instead of all failing.
  assert.equal(await codeSmsAdapter({ magfa, finnotech: { ...finnotech, enabled: () => false } }), magfaSms);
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

test("sms failover: without its setting row it is off", async () => {
  await settings();
  await query("DELETE FROM sms_failover");
  try {
    assert.deepEqual(await failoverSetting(), { enabled: false, version: 0 });
    assert.equal(await codeSmsAdapter(), magfaSms);
    assert.equal(await fallbackSms(), null);
  } finally {
    await query("INSERT INTO sms_failover DEFAULT VALUES");
  }
});

test("sms failover: a crash during the second send leaves the outcome unknown and nothing is sent again", async () => {
  await queued();
  // The process ended after claiming the moved record and before recording a result.
  await query(`UPDATE notification_record SET status = 'sending', failover_to = 'finnotech', attempt_count = 2,
    claimed_provider = 'finnotech', claimed_at = clock_timestamp() - interval '1 day' WHERE channel = 'sms'`);
  const first = fake("magfa", accepted);
  const second = fake("finnotech", accepted);
  await dispatchDue({ sms: first.provider, email: fake("email", accepted).provider, smsFallback: second.provider });
  assert.deepEqual([first.sent.length, second.sent.length], [0, 0]);
  assert.equal((await sms()).status, "unknown");

  // A code whose second send never answered is unknown, and repeating the request sends nothing.
  await settings();
  process.env.NOTIFICATION_ACCESS_CODE_SMS_ENABLED = "true";
  try {
    await updateProvider(operator, "magfa", { enabled: false, isDefault: true, sender: "3000000000", version: 1 });
    const input = { message_key: randomUUID(), recipient: "09120000000", code: "918273" };
    const refusing = fake("magfa", refused);
    let calls = 0;
    const dying = { ...fake("finnotech", accepted).provider, send: async (): Promise<SendResult> => { calls++; throw new Error("synthetic"); } };
    await assert.rejects(sendAccessCode(input, refusing.provider, "access_code", async () => dying));
    assert.equal((await sendAccessCode(input, refusing.provider, "access_code", async () => dying)).outcome, "unknown");
    assert.deepEqual([refusing.sent.length, calls], [1, 1]);
  } finally {
    delete process.env.NOTIFICATION_ACCESS_CODE_SMS_ENABLED;
    await settings();
  }
});

test("sms failover: the route asks for the channels key once and passes the refusals on", async () => {
  await settings();
  const asked: unknown[] = [];
  setAdminAuthority({ authorize: async (_req, permission, options) => { asked.push([permission, options?.sensitive]); return { operatorId: operator }; } });
  @Module({ controllers: [AdminController] })
  class TestModule {}
  const app = await NestFactory.create(TestModule, { logger: false });
  await app.listen(0, "127.0.0.1");
  const url = `${await app.getUrl()}/internal/v1/admin/sms-failover`;
  const post = (body: object) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  try {
    const notReady = await post({ enabled: true, version: 1 });
    assert.equal(notReady.status, 409);
    assert.equal(((await notReady.json()) as { code: string }).code, "SECOND_PROVIDER_NOT_READY");
    assert.equal((await post({ enabled: false, version: 9 })).status, 409);
    assert.equal((await post({ enabled: false, version: 1 })).status, 201);
    assert.deepEqual(await failoverSetting(), { enabled: false, version: 2 });
    assert.deepEqual(asked[0], ["communications:channels_manage", true]);
    setAdminAuthority(null);
    assert.equal((await post({ enabled: false, version: 2 })).status, 503);
  } finally {
    setAdminAuthority(null);
    await app.close();
    await settings();
  }
});
