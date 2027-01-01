/**
 * The notices of one synthetic transaction, steps 10 and 13 to 15, in order: events in the shape
 * their producers write them and the default texts of the migrations, published for the test.
 * Nothing leaves: the providers are stand-ins.
 */
import { strict as assert } from "assert";
import { randomUUID } from "crypto";
import { readFileSync } from "fs";
import { join } from "path";
import { test } from "../harness";
import { dispatchDue } from "../../src/delivery/dispatcher";
import type { Providers } from "../../src/delivery/providers";
import { query, withTransaction } from "../../src/infra/db";
import { applyMarketEvent } from "../../src/market/notices";
import type { AccountContactPort } from "../../src/market/recipients";

const SWITCHES = ["CONFIRMATION_SMS", "CONFIRMATION_EMAIL", "INVOICE", "PAYMENT"].map((name) => `NOTIFICATION_${name}_NOTICES_ENABLED`)
  // Without it the worker claims no e-mail at all.
  .concat("NOTIFICATION_EMAIL_ENABLED");
const TEXTS = ["V25__confirmation_texts", "V27__approved_market_texts", "V38__invoice_notice_texts", "V39__established_email_and_payment_texts"];
const MOBILE = "+989120000000";
const FEE = "125000000";

async function publishDefaults() {
  await query("TRUNCATE in_app_inbox_item, delivery_attempt, notification_record, event_inbox, notification_template, market_deferred_event, market_closed_subject");
  await withTransaction(async (db) => {
    for (const file of TEXTS) await query(readFileSync(join(__dirname, `../../flyway/sql/${file}.sql`), "utf8"), [], db);
    await query("UPDATE notification_template SET status = 'active', published_at = now() WHERE status = 'draft'", [], db);
  });
}

type Row = { template_key: string; channel: string; party: string; status: string; failure_code: string | null; subject: string | null; body: string };
const rows = () => query<Row>(
  `SELECT template_key, channel, recipient_party_id::text AS party, status, failure_code, subject, body
     FROM notification_record ORDER BY template_key, channel`,
);

test("journey notices: one transaction from the result to a withdrawn payment", async () => {
  const organizer = randomUUID();
  const winner = randomUUID();
  const accounts = new Map([[organizer, randomUUID()], [winner, randomUUID()]]);
  const sent: Array<{ to: string; text: string }> = [];
  const provider = { name: "stand-in", send: async (m: { to: string; text: string }) => { sent.push(m); return { outcome: "accepted", providerMessageId: randomUUID() }; } };
  const providers = { sms: provider, email: provider } as unknown as Providers;
  const port: AccountContactPort = {
    accountsOf: async (party) => [accounts.get(party)!],
    addressOf: async (account, channel) => (channel === "sms" ? MOBILE : `${account}@example.test`),
  };

  const allocation = randomUUID();
  const invoice = randomUUID();
  const parties = { participant_party_id: winner, organizer_party_id: organizer };
  const subject = { allocation_id: allocation, opportunity_id: randomUUID(), ...parties };
  const deadline = new Date(Date.now() + 86_400_000).toISOString();
  const event = (eventType: string, payload: Record<string, unknown>) =>
    ({ event_id: randomUUID(), event_type: eventType, schema_version: 1, payload });
  const settlement = (previous: string, resulting: string) => event("fee.invoice_settlement_changed", {
    transition_id: randomUUID(), invoice_id: invoice, allocation_id: allocation, trading_party_id: winner,
    previous_status: previous, resulting_status: resulting, fee_outstanding: resulting !== "settled", synthetic_test: true,
  });
  const journey = [
    // Step 10: the result, then one side's answer.
    event("allocation.created", { ...subject, status: "provisional", reservation_expires_at: deadline, confirm_deadline: deadline, window_held: false }),
    event("allocation.side_confirmed", { ...subject, side: "participant", confirmed_at: new Date().toISOString(), confirm_deadline: deadline }),
    event("allocation.established", { ...subject, established_at: new Date().toISOString(), synthetic_test: true }),
    // Steps 13 to 15: the invoice, its confirmed payment, and that confirmation withdrawn.
    event("fee.invoice_issued", {
      invoice_id: invoice, invoice_number: "TEST-1", allocation_id: allocation, liable_party_id: winner, liable_side: "participant",
      fee_amount_irr: FEE, synthetic_test: true,
    }),
    settlement("issued", "settled"),
    settlement("settled", "issued"),
  ];

  for (const name of SWITCHES) process.env[name] = "true";
  try {
    await publishDefaults();
    for (const step of journey.slice(0, 2)) assert.equal(await applyMarketEvent(step, port), "notified");
    await dispatchDue(providers, 20, port);
    // The side that has answered is not asked again; the other one is.
    assert.deepEqual(sent.map((m) => m.to), [MOBILE]);
    const texted = (await rows()).filter((r) => r.channel === "sms");
    assert.deepEqual(texted.map((r) => `${r.party}:${r.status}`).sort(), [`${organizer}:accepted`, `${winner}:cancelled`].sort());

    for (const step of journey.slice(2)) assert.equal(await applyMarketEvent(step, port), "notified");
    await dispatchDue(providers, 20, port);

    const all = await rows();
    assert.deepEqual(
      all.map((r) => `${r.template_key}/${r.channel}/${r.party === winner ? "winner" : "organizer"}`).sort(),
      [
        "confirmation.awaiting_you/in_app/organizer",
        "confirmation.established/email/organizer", "confirmation.established/email/winner",
        "confirmation.established/in_app/organizer", "confirmation.established/in_app/winner",
        "confirmation.result_organizer/in_app/organizer", "confirmation.result_organizer/sms/organizer",
        "confirmation.result_winner/in_app/winner", "confirmation.result_winner/sms/winner",
        "invoice.issued/email/winner", "invoice.issued/in_app/winner",
        "payment.confirmed/in_app/winner",
        "payment.withdrawn/email/winner", "payment.withdrawn/in_app/winner",
      ],
    );
    assert.equal(sent.length, 5, "one SMS and four e-mails");
    assert.deepEqual(all.filter((r) => r.failure_code && r.failure_code !== "CONFIRMATION_NO_LONGER_OPEN"), []);
    for (const r of all) {
      const text = `${r.subject ?? ""} ${r.body}`;
      // Every default text renders with what the event gives, and names no party and no amount.
      for (const hidden of ["{{", organizer, winner, FEE]) assert.ok(!text.includes(hidden), `${r.template_key}/${r.channel}: ${hidden}`);
    }
    for (const r of all.filter((x) => /^(invoice|payment|confirmation\.established)/.test(x.template_key))) {
      assert.ok(r.body.startsWith("[آزمایشی] "), `${r.template_key}/${r.channel} is labelled`);
    }
    assert.ok(all.filter((r) => r.template_key === "invoice.issued").every((r) => r.body.includes("TEST-1")));

    // Redelivery of the whole journey changes nothing.
    for (const step of journey) assert.equal(await applyMarketEvent(step, port), "duplicate");
    await dispatchDue(providers, 20, port);
    assert.deepEqual([(await rows()).length, sent.length], [14, 5]);
  } finally {
    for (const name of SWITCHES) delete process.env[name];
  }
});
