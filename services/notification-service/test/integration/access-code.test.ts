/** SIMULATED: a synthetic adapter. No provider is called and nothing is delivered. */
import { strict as assert } from "assert";
import { randomUUID } from "crypto";
import { test } from "../harness";
import { query } from "../../src/infra/db";
import { updateProvider } from "../../src/delivery/sms-providers";
import { accessCodeText, sendAccessCode, setAccessCodeProvider } from "../../src/delivery/access-code";
import { cleanDeliveryRecords } from "../../src/retention/retention";
import type { ChannelProvider, OutboundMessage } from "../../src/delivery/providers";

const RECIPIENT = "09120000000";
const CODE = "918273";

test("access code: off by default, sent once per key, code and number never stored", async () => {
  await query(`TRUNCATE sms_access_code_send;
    UPDATE sms_provider SET enabled = FALSE, is_default = (provider_key = 'magfa'), sender = NULL, row_version = 1`);
  const sent: OutboundMessage[] = [];
  const fake: ChannelProvider = {
    name: "magfa",
    enabled: () => true,
    send: async (m) => { sent.push(m); return { outcome: "accepted", providerMessageId: "7" }; },
  };
  const input = { message_key: randomUUID(), recipient: RECIPIENT, code: CODE };
  delete process.env.NOTIFICATION_ACCESS_CODE_SMS_ENABLED;
  assert.equal((await sendAccessCode(input, fake)).errorCode, "SMS_SENDING_DISABLED");
  process.env.NOTIFICATION_ACCESS_CODE_SMS_ENABLED = "true";
  try {
    assert.equal((await sendAccessCode(input, fake)).errorCode, "SMS_PROVIDER_NOT_CONFIGURED");
    // A sender line is enough: operational SMS stays disabled in the Panel.
    await updateProvider(randomUUID(), "magfa", { enabled: false, isDefault: true, sender: "3000000000", version: 1 });
    for (const bad of [{ ...input, message_key: "1" }, { ...input, recipient: "123" }, { ...input, code: "ab12" }]) {
      await assert.rejects(sendAccessCode(bad, fake), (e: { code?: string }) => e.code === "VALIDATION_FAILED");
    }
    assert.equal(sent.length, 0);

    // A text that cannot be read leaves no record and calls no provider.
    await query("ALTER TABLE notification_template RENAME TO notification_template_away");
    try {
      await assert.rejects(sendAccessCode(input, fake));
    } finally {
      await query("ALTER TABLE notification_template_away RENAME TO notification_template");
    }
    assert.equal(sent.length, 0);
    assert.equal((await query("SELECT 1 FROM sms_access_code_send")).length, 0);

    const expected = { outcome: "accepted", providerMessageId: "7" };
    assert.deepEqual(await sendAccessCode(input, fake), expected);
    assert.deepEqual(await sendAccessCode(input, fake), expected);
    assert.equal(sent.length, 1);
    assert.deepEqual([sent[0].to, sent[0].text], ["+989120000000", accessCodeText(CODE)]);
    await assert.rejects(
      sendAccessCode({ ...input, recipient: "09120000001" }, fake),
      (e: { code?: string }) => e.code === "MESSAGE_KEY_REUSED",
    );

    // A send that broke off leaves an unknown outcome and is not repeated.
    const broken = { message_key: randomUUID(), recipient: RECIPIENT, code: CODE };
    await assert.rejects(sendAccessCode(broken, { ...fake, send: async () => { throw new Error("broke off"); } }));
    assert.deepEqual(await sendAccessCode(broken, fake), { outcome: "unknown" });
    assert.equal(sent.length, 1);

    // The replacement a test of the built service uses.
    setAccessCodeProvider(fake);
    assert.equal((await sendAccessCode({ ...broken, message_key: randomUUID() })).outcome, "accepted");
    setAccessCodeProvider(null);
    assert.equal(sent.length, 2);

    const stored = JSON.stringify(await query("SELECT * FROM sms_access_code_send"));
    assert.ok(!stored.includes(CODE) && !stored.includes("9120000000"));
  } finally {
    delete process.env.NOTIFICATION_ACCESS_CODE_SMS_ENABLED;
  }
});

test("result confirmation code: own switch and kind, only an approved text, kept by cleanup", async () => {
  await query(`TRUNCATE sms_access_code_send;
    UPDATE sms_provider SET enabled = FALSE, is_default = (provider_key = 'magfa'), sender = NULL, row_version = 1`);
  await updateProvider(randomUUID(), "magfa", { enabled: false, isDefault: true, sender: "3000000000", version: 1 });
  const sent: OutboundMessage[] = [];
  const fake: ChannelProvider = {
    name: "magfa",
    enabled: () => true,
    send: async (m) => { sent.push(m); return { outcome: "accepted", providerMessageId: "8" }; },
  };
  const input = { message_key: randomUUID(), recipient: RECIPIENT, code: CODE };
  const confirm = () => sendAccessCode(input, fake, "result_confirmation");
  process.env.NOTIFICATION_ACCESS_CODE_SMS_ENABLED = "true";
  try {
    assert.equal((await confirm()).errorCode, "SMS_SENDING_DISABLED", "the access-code switch does not open it");
    process.env.NOTIFICATION_RESULT_CONFIRMATION_SMS_ENABLED = "true";
    await query("DELETE FROM notification_template WHERE template_key = 'confirmation.code'");
    assert.equal((await confirm()).errorCode, "SMS_TEXT_NOT_APPROVED");
    assert.equal(sent.length, 0);
    await query(
      `INSERT INTO notification_template (template_key, channel, locale, version, status, body, published_by, published_at)
       VALUES ('confirmation.code', 'sms', 'fa-IR', 1, 'active', 'synthetic {{code}}', gen_random_uuid(), now())`,
    );
    await assert.rejects(sendAccessCode({ ...input, code: "1234" }, fake, "result_confirmation"), (e: { code?: string }) => e.code === "VALIDATION_FAILED");
    assert.equal((await confirm()).outcome, "accepted");
    assert.equal(sent[0].text, `synthetic ${CODE}`);
    await assert.rejects(sendAccessCode(input, fake), (e: { code?: string }) => e.code === "MESSAGE_KEY_REUSED");

    await query("UPDATE sms_access_code_send SET created_at = clock_timestamp() - interval '400 days'");
    await cleanDeliveryRecords();
    assert.equal((await query("SELECT 1 FROM sms_access_code_send")).length, 1);
  } finally {
    delete process.env.NOTIFICATION_ACCESS_CODE_SMS_ENABLED;
    delete process.env.NOTIFICATION_RESULT_CONFIRMATION_SMS_ENABLED;
  }
});
