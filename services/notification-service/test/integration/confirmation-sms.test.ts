import { strict as assert } from "assert";
import { randomUUID } from "crypto";
import { test } from "../harness";
import { dispatchDue } from "../../src/delivery/dispatcher";
import type { Providers } from "../../src/delivery/providers";
import { query } from "../../src/infra/db";
import { applyMarketEvent } from "../../src/market/notices";
import { addressFrom, type AccountContactPort, type RecipientsPort } from "../../src/market/recipients";

const participant = randomUUID();
const organizer = randomUUID();
const accounts = new Map([[participant, randomUUID()], [organizer, randomUUID()]]);
const recipients: RecipientsPort = { accountsOf: async (party) => [accounts.get(party)!] };
const announced = () => ({
  event_id: randomUUID(), event_type: "allocation.created", schema_version: 1,
  payload: {
    allocation_id: randomUUID(), opportunity_id: randomUUID(), participant_party_id: participant, organizer_party_id: organizer,
    confirm_deadline: new Date(Date.now() + 86_400_000).toISOString(),
  },
});

async function fresh() {
  await query("TRUNCATE in_app_inbox_item, delivery_attempt, notification_record, event_inbox, notification_template, market_deferred_event, market_closed_subject");
  await query(
    `INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body, published_at)
     SELECT k, c, 'fa-IR', 1, 'active', CASE WHEN c = 'sms' THEN NULL ELSE 's' END, 'by {{deadline}}', now()
       FROM (VALUES ('confirmation.result_winner'), ('confirmation.result_organizer')) AS t(k),
            (VALUES ('in_app'), ('sms')) AS u(c)`,
  );
}

const texts = () => query<{ status: string }>("SELECT status FROM notification_record WHERE channel = 'sms'");

test("result SMS: switched off, the result is told in the application only", async () => {
  await fresh();
  await applyMarketEvent(announced(), recipients);
  assert.equal((await texts()).length, 0);
});

test("result SMS: each side once, at its verified Iranian number", async () => {
  process.env.NOTIFICATION_CONFIRMATION_SMS_NOTICES_ENABLED = "true";
  try {
    await fresh();
    await applyMarketEvent(announced(), recipients);
    const sent: string[] = [];
    const providers = {
      sms: { name: "sms", send: async (m: { to: string }) => { sent.push(m.to); return { outcome: "accepted", providerMessageId: m.to }; } },
      email: { name: "email", send: async () => { throw new Error("no e-mail"); } },
    } as unknown as Providers;
    const port: AccountContactPort = {
      accountsOf: recipients.accountsOf,
      addressOf: async (account) => (account === accounts.get(participant) ? "+989120000000" : "+971500000000"),
    };
    await dispatchDue(providers, 20, port);
    assert.deepEqual(sent, ["+989120000000"]);
    assert.deepEqual((await texts()).map((r) => r.status).sort(), ["accepted", "failed"]);
  } finally {
    delete process.env.NOTIFICATION_CONFIRMATION_SMS_NOTICES_ENABLED;
  }
});

test("result SMS: an account identity does not allow, or an answer without the field, gets none", () => {
  assert.deepEqual(
    [{ address: "+989120000000" }, { address: "+989120000000", smsAllowed: false }, { address: "+989120000000", smsAllowed: true }]
      .map((body) => addressFrom("sms", body)),
    [false, false, "+989120000000"],
  );
  assert.equal(addressFrom("email", { address: "a@example.test" }), "a@example.test");
});

