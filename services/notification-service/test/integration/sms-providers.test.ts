/** SIMULATED: synthetic adapters. No provider is called and nothing is delivered. */
import { strict as assert } from "assert";
import { randomUUID } from "crypto";
import { test } from "../harness";
import { query } from "../../src/infra/db";
import { listProviders, reconcileSms, selectedSms, updateProvider } from "../../src/delivery/sms-providers";
import type { ChannelProvider, DeliveryReport } from "../../src/delivery/providers";

const operator = randomUUID();
const reset = () => query(`TRUNCATE in_app_inbox_item, delivery_attempt, notification_record;
  UPDATE sms_provider SET enabled = FALSE, is_default = FALSE, sender = NULL, row_version = 1;
  UPDATE sms_provider SET is_default = TRUE WHERE provider_key = 'magfa'`);
const code = (expected: string) => (err: { code?: string }) => err.code === expected;

const adapter = (on: boolean): ChannelProvider => ({
  name: "magfa",
  enabled: () => on,
  send: async () => { throw new Error("nothing may be sent here"); },
});

test("sms providers: Magfa is the default, nothing is enabled, and both switches are needed", async () => {
  await reset();
  const rows = await listProviders();
  assert.deepEqual(rows.map((r) => [r.key, r.isDefault, r.enabled, r.available]),
    [["magfa", true, false, true], ["finnotech", false, false, true]]);
  assert.equal((await selectedSms({ magfa: adapter(true) })).name, "sms-off");
  await updateProvider(operator, "magfa", { enabled: true, isDefault: true, sender: "3000000000", version: 1 });
  assert.equal((await selectedSms({ magfa: adapter(true) })).name, "magfa");
  // The deployment switch cannot be overridden from the Panel.
  assert.equal((await selectedSms({ magfa: adapter(false) })).name, "sms-off");
});

test("sms providers: refusals, one default, version check and an audit without the sender", async () => {
  await reset();
  // Its own operator: the audit of the other test is not counted.
  const other = randomUUID();
  const on = { enabled: true, isDefault: true, sender: "3000000000" };
  await assert.rejects(updateProvider(other, "unknown", { ...on, version: 1 }), code("NOT_FOUND"));
  await assert.rejects(updateProvider(other, "magfa", { ...on, sender: null, version: 1 }), code("SENDER_REQUIRED"));
  await assert.rejects(updateProvider(other, "magfa", { ...on, sender: "abc", version: 1 }), code("VALIDATION_FAILED"));
  await assert.rejects(updateProvider(other, "magfa", { ...on, isDefault: false, version: 1 }), code("DEFAULT_REQUIRED"));
  await updateProvider(other, "magfa", { ...on, version: 1 });
  await assert.rejects(updateProvider(other, "magfa", { ...on, version: 1 }), code("VERSION_CONFLICT"));
  const audits = await query<{ details: unknown }>("SELECT details FROM communication_audit WHERE action = 'sms_provider.update' AND actor_operator_id = $1", [other]);
  assert.equal(audits.length, 1);
  assert.ok(!JSON.stringify(audits).includes("3000000000"));
});

async function smsRecord(status: "accepted" | "unknown", providerMessageId: string | null, age = "1 minute"): Promise<string> {
  const id = randomUUID();
  await query(
    `INSERT INTO notification_record (notification_id, class, event_type, dedupe_key, recipient_kind, channel, locale,
       template_version, body, status, expires_at)
     VALUES ($1, 'critical', 'synthetic', $3, 'none', 'sms', 'fa-IR', 1, 'synthetic', $2, now() + interval '1 day')`,
    [id, status, id],
  );
  await query(
    `INSERT INTO delivery_attempt (delivery_attempt_id, notification_id, attempt_no, provider, provider_message_id, outcome, attempted_at)
     VALUES ($1, $2, 1, 'magfa', $3, $4, now() - $5::interval)`,
    [randomUUID(), id, providerMessageId, status, age],
  );
  return id;
}
const state = async (id: string) =>
  (await query<{ status: string; delivery: string | null }>("SELECT status, delivery_state AS delivery FROM notification_record WHERE notification_id = $1", [id]))[0];

test("sms providers: Finnotech is used only once it is the enabled default, with no fallback", async () => {
  await reset();
  const fake = (name: string): ChannelProvider => ({ ...adapter(true), name });
  const both = { magfa: fake("magfa"), finnotech: fake("finnotech") };
  await updateProvider(operator, "finnotech", { enabled: true, isDefault: true, sender: "200000", version: 1 });
  assert.equal((await selectedSms(both)).name, "finnotech");
  assert.equal((await selectedSms({ magfa: both.magfa, finnotech: { ...both.finnotech, enabled: () => false } })).name, "sms-off");
  await reset();
});

test("sms providers: a default that cannot send does not replace one that can", async () => {
  await reset();
  const able = (on: boolean) => ({ ...adapter(on), hasCredentials: () => true });
  const input = { enabled: true, isDefault: true, sender: "200000", version: 1 };
  await updateProvider(operator, "magfa", { ...input, sender: "3000000000" }, { magfa: able(true), finnotech: able(false) });
  await assert.rejects(updateProvider(operator, "finnotech", input, { magfa: able(true), finnotech: able(false) }), code("PROVIDER_CANNOT_SEND"));
  await assert.rejects(updateProvider(operator, "finnotech", { ...input, enabled: false }, { magfa: able(true), finnotech: able(true) }), code("PROVIDER_CANNOT_SEND"));
  await updateProvider(operator, "finnotech", input, { magfa: able(true), finnotech: able(true) });
  await reset();
});

test("sms reconciliation: statuses are recorded, an unknown is resolved only when found, nothing is sent", async () => {
  await reset();
  const delivered = await smsRecord("accepted", "1");
  const found = await smsRecord("unknown", null);
  const lost = await smsRecord("unknown", null);
  const old = await smsRecord("accepted", "2", "25 hours");
  const asked: string[] = [];
  const answers: Record<string, DeliveryReport["state"]> = { [delivered]: "delivered", [found]: "submitted", [lost]: "unknown" };
  const fake: ChannelProvider = {
    ...adapter(false),
    report: async ({ messageKey }) => { asked.push(messageKey); return { state: answers[messageKey] }; },
  };
  assert.equal(await reconcileSms(fake), 3);
  assert.deepEqual(await state(delivered), { status: "accepted", delivery: "delivered" });
  assert.deepEqual(await state(found), { status: "accepted", delivery: "submitted" });
  assert.deepEqual(await state(lost), { status: "unknown", delivery: null });
  assert.deepEqual(await state(old), { status: "accepted", delivery: "unreported" });
  assert.ok(!asked.includes(old));
  // Not asked again before the next interval.
  assert.equal(await reconcileSms(fake), 0);
});
