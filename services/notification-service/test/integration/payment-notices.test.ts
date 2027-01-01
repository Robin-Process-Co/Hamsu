import { strict as assert } from "assert";
import { randomUUID } from "crypto";
import { test } from "../harness";
import { query } from "../../src/infra/db";
import { applyMarketEvent } from "../../src/market/notices";
import type { RecipientsPort } from "../../src/market/recipients";

const recipients: RecipientsPort = { accountsOf: async () => [randomUUID()] };
const envelope = (eventType: string, payload: Record<string, unknown>) =>
  ({ event_id: randomUUID(), event_type: eventType, schema_version: 1, payload });
const settlement = (previous: string, resulting: string) =>
  envelope("fee.invoice_settlement_changed", { trading_party_id: randomUUID(), previous_status: previous, resulting_status: resulting });
const records = () => query<{ template_key: string; channel: string }>(
  "SELECT template_key, channel FROM notification_record ORDER BY template_key, channel",
);
const clean = () => query("TRUNCATE in_app_inbox_item, delivery_attempt, notification_record, event_inbox, market_deferred_event, market_closed_subject");

test("payment notices: switched off, a settlement says nothing", async () => {
  await clean();
  assert.equal(await applyMarketEvent(settlement("issued", "settled"), recipients), "ignored");
  assert.equal((await records()).length, 0);
});

test("payment notices: confirmed in the application, a withdrawal also by e-mail; a recorded transaction by e-mail too", async () => {
  process.env.NOTIFICATION_PAYMENT_NOTICES_ENABLED = "true";
  process.env.NOTIFICATION_CONFIRMATION_EMAIL_NOTICES_ENABLED = "true";
  try {
    await clean();
    await applyMarketEvent(settlement("issued", "settled"), recipients);
    await applyMarketEvent(settlement("settled", "issued"), recipients);
    assert.equal(await applyMarketEvent(settlement("issued", "debt_posted"), recipients), "ignored");
    assert.deepEqual((await records()).map((r) => [r.template_key, r.channel]), [
      ["payment.confirmed", "in_app"], ["payment.withdrawn", "email"], ["payment.withdrawn", "in_app"],
    ]);
    await clean();
    await applyMarketEvent(
      envelope("allocation.established", { participant_party_id: randomUUID(), organizer_party_id: randomUUID() }), recipients,
    );
    assert.deepEqual((await records()).map((r) => r.channel), ["email", "email", "in_app", "in_app"]);
  } finally {
    delete process.env.NOTIFICATION_PAYMENT_NOTICES_ENABLED;
    delete process.env.NOTIFICATION_CONFIRMATION_EMAIL_NOTICES_ENABLED;
  }
});

test("payment notices: a marked settlement and a marked transaction are labelled as a test", async () => {
  process.env.NOTIFICATION_PAYMENT_NOTICES_ENABLED = "true";
  try {
    await clean();
    await query("TRUNCATE notification_template");
    await query(
      `INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body, published_at)
       SELECT k, 'in_app', 'fa-IR', 1, 'active', 's', 'text', now()
         FROM (VALUES ('payment.confirmed'), ('confirmation.established')) AS t(k)`,
    );
    const marked = settlement("issued", "settled");
    await applyMarketEvent({ ...marked, payload: { ...marked.payload, synthetic_test: true } }, recipients);
    await applyMarketEvent(envelope("allocation.established",
      { participant_party_id: randomUUID(), organizer_party_id: randomUUID(), synthetic_test: true }), recipients);
    await applyMarketEvent(settlement("issued", "settled"), recipients);
    await applyMarketEvent(envelope("allocation.established",
      { participant_party_id: randomUUID(), organizer_party_id: randomUUID(), synthetic_test: null }), recipients);
    const real = settlement("issued", "settled");
    await applyMarketEvent({ ...real, payload: { ...real.payload, synthetic_test: false } }, recipients);
    const rows = await query<{ body: string }>("SELECT body FROM notification_record ORDER BY body");
    assert.deepEqual(rows.map((r) => r.body).sort(), [...Array(5).fill("[آزمایشی] text"), "text", "text"].sort());
  } finally {
    delete process.env.NOTIFICATION_PAYMENT_NOTICES_ENABLED;
  }
});

