/** SIMULATED: synthetic adapters. No provider is called and nothing is delivered. */
import { strict as assert } from "assert";
import { randomUUID } from "crypto";
import { test } from "../harness";
import { query } from "../../src/infra/db";
import { updateProvider } from "../../src/delivery/sms-providers";
import { checkSmsTest, listSmsTests, sendTestSms, TEST_TEXT } from "../../src/delivery/sms-test";
import type { ChannelProvider, OutboundMessage } from "../../src/delivery/providers";
import { cleanDeliveryRecords } from "../../src/retention/retention";

const operator = randomUUID();
const code = (expected: string) => (err: { code?: string }) => err.code === expected;
const RECIPIENT = "09120000000";

function fake(on: boolean, sent: OutboundMessage[]): Record<string, ChannelProvider> {
  return {
    magfa: {
      name: "magfa",
      enabled: () => on,
      send: async (m) => { sent.push(m); return { outcome: "accepted", providerMessageId: "7" }; },
      report: async () => ({ state: "delivered" }),
    },
  };
}

test("sms test send: nothing while off, one masked record per send, delivery read, hourly limit", async () => {
  await query(`TRUNCATE sms_test_send;
    UPDATE sms_provider SET enabled = FALSE, is_default = (provider_key = 'magfa'), sender = NULL, row_version = 1`);
  const sent: OutboundMessage[] = [];
  await assert.rejects(sendTestSms(operator, RECIPIENT, fake(true, sent)), code("SMS_PROVIDER_NOT_CONFIGURED"));
  // A sender line is enough: operational SMS stays disabled in the Panel.
  await updateProvider(operator, "magfa", { enabled: false, isDefault: true, sender: "3000000000", version: 1 });
  await assert.rejects(sendTestSms(operator, RECIPIENT, fake(false, sent)), code("SMS_SENDING_DISABLED"));
  await assert.rejects(sendTestSms(operator, "12345", fake(true, sent)), code("VALIDATION_FAILED"));
  assert.equal(sent.length, 0);
  assert.equal((await listSmsTests()).length, 0);

  const first = await sendTestSms(operator, RECIPIENT, fake(true, sent));
  assert.deepEqual([first.outcome, first.recipient], ["accepted", "+98******0000"]);
  assert.deepEqual([sent[0].to, sent[0].text, sent[0].messageKey], ["+989120000000", TEST_TEXT, first.testId]);
  const checked = await checkSmsTest(first.testId, fake(false, sent));
  assert.deepEqual([checked.delivery, checked.answered], ["delivered", true]);
  const silent = { magfa: { ...fake(true, sent).magfa, report: async () => ({ state: "unknown" as const }) } };
  assert.equal((await checkSmsTest(first.testId, silent)).answered, false);

  await sendTestSms(operator, RECIPIENT, fake(true, sent));
  await sendTestSms(operator, RECIPIENT, fake(true, sent));
  await assert.rejects(sendTestSms(operator, RECIPIENT, fake(true, sent)), code("TEST_LIMIT_REACHED"));
  assert.equal(sent.length, 3);
  const stored = await query("SELECT * FROM sms_test_send");
  const audits = await query("SELECT details FROM communication_audit WHERE action = 'sms_provider.test_send'");
  assert.ok(!JSON.stringify([stored, audits]).includes("9120000000"));
});

test("sms test send: a check of something that is not an id finds nothing", async () => {
  await assert.rejects(checkSmsTest("not-an-id", {}), code("NOT_FOUND"));
});

test("sms send records: deleted 180 days after a final outcome; unanswered ones are kept", async () => {
  await query("TRUNCATE sms_test_send, sms_access_code_send");
  for (const [outcome, age] of [["accepted", 181], ["refused", 181], ["unknown", 181], ["sending", 181], ["accepted", 179]]) {
    await query(
      `INSERT INTO sms_access_code_send (message_key, recipient_masked, outcome, created_at)
       VALUES ($1, '0912***0000', $2, clock_timestamp() - make_interval(days => $3))`,
      [randomUUID(), outcome, age],
    );
    await query(
      `INSERT INTO sms_test_send (test_id, provider_key, requested_by, recipient_masked, outcome, created_at)
       VALUES ($1, 'magfa', $2, '0912***0000', $3, clock_timestamp() - make_interval(days => $4))`,
      [randomUUID(), operator, outcome, age],
    );
  }
  await cleanDeliveryRecords(1);
  for (const table of ["sms_access_code_send", "sms_test_send"]) {
    const left = await query<{ outcome: string }>(`SELECT outcome FROM ${table} ORDER BY outcome`);
    assert.deepEqual(left.map((r) => r.outcome), ["accepted", "sending", "unknown"], table);
  }
});
