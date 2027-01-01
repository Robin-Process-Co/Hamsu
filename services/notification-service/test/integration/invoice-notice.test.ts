import { strict as assert } from "assert";
import { randomUUID } from "crypto";
import { readFileSync } from "fs";
import { join } from "path";
import { test } from "../harness";
import { previewTemplate } from "../../src/admin/templates";
import { listInbox } from "../../src/center/inbox";
import { dispatchDue } from "../../src/delivery/dispatcher";
import type { Providers } from "../../src/delivery/providers";
import { query } from "../../src/infra/db";
import { applyMarketEvent } from "../../src/market/notices";
import type { AccountContactPort, RecipientsPort } from "../../src/market/recipients";

const party = randomUUID();
const account = randomUUID();
const recipients: RecipientsPort = { accountsOf: async () => [account] };
const issued = (number = "INV-1405-000007") => ({
  event_id: randomUUID(), event_type: "fee.invoice_issued", schema_version: 1,
  payload: { invoice_id: randomUUID(), invoice_number: number, liable_party_id: party, fee_amount_irr: "987654321" },
});
const sent: Array<{ to: string; text: string }> = [];
const providers = {
  sms: { name: "sms", enabled: () => false, send: async () => { throw new Error("no SMS"); } },
  email: { name: "email", send: async (m: { to: string; text: string }) => { sent.push(m); return { outcome: "accepted", providerMessageId: "1" }; } },
} as unknown as Providers;
const port = (address: string | null, accounts = [account]): AccountContactPort =>
  ({ accountsOf: async () => accounts, addressOf: async () => address });

const emails = () => query<{ status: string; failure_code: string | null }>(
  "SELECT status, failure_code FROM notification_record WHERE channel = 'email' ORDER BY created_at",
);

async function fresh() {
  await query("TRUNCATE in_app_inbox_item, delivery_attempt, notification_record, event_inbox, notification_template, market_deferred_event, market_closed_subject");
  await query(
    `INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body, published_at)
     SELECT 'invoice.issued', c, 'fa-IR', 1, 'active', 's', 'number {{number}}', now() FROM (VALUES ('in_app'), ('email')) AS t(c)`,
  );
  sent.length = 0;
}

async function switchedOn(run: () => Promise<void>) {
  process.env.NOTIFICATION_INVOICE_NOTICES_ENABLED = "true";
  process.env.NOTIFICATION_EMAIL_ENABLED = "true";
  try {
    await run();
  } finally {
    delete process.env.NOTIFICATION_INVOICE_NOTICES_ENABLED;
    delete process.env.NOTIFICATION_EMAIL_ENABLED;
  }
}

test("invoice notice: switched off, an issued invoice says and sends nothing", async () => {
  await fresh();
  assert.equal(await applyMarketEvent(issued(), recipients), "ignored");
  assert.equal((await query("SELECT 1 FROM notification_record")).length, 0);
});

test("invoice notice: in the application and by e-mail, once, with the number and no amount", () => switchedOn(async () => {
  await fresh();
  const event = issued();
  assert.equal(await applyMarketEvent(event, recipients), "notified");
  assert.equal(await applyMarketEvent(event, recipients), "duplicate");
  assert.equal((await listInbox(account)).items[0].body, "number INV-1405-000007");
  await dispatchDue(providers, 20, port("payer@example.test"));
  assert.deepEqual(sent.map((m) => [m.to, m.text]), [["payer@example.test", "number INV-1405-000007"]]);
  assert.deepEqual(await emails(), [{ status: "accepted", failure_code: null }]);
}));

test("invoice notice: no e-mail to an account that stopped acting or has no verified address; a failed read is retried", () => switchedOn(async () => {
  for (const [accounts, expected] of [
    [port("x@example.test", []), { status: "cancelled", failure_code: "RECIPIENT_NOT_AUTHORIZED" }],
    [port(null), { status: "failed", failure_code: "CONTACT_UNVERIFIED" }],
    [{ accountsOf: async () => { throw new Error("away"); }, addressOf: async () => null },
      { status: "pending", failure_code: "RECIPIENT_LOOKUP_FAILED" }],
  ] as const) {
    await fresh();
    await applyMarketEvent(issued(), recipients);
    await dispatchDue(providers, 20, accounts);
    assert.deepEqual([sent.length, await emails()], [0, [expected]]);
  }
}));

test("invoice notice: the default text is a draft the Admin Panel can preview", () => {
  const sql = readFileSync(join(__dirname, "../../flyway/sql/V38__invoice_notice_texts.sql"), "utf8");
  const text = /'draft', '([^']+)',\s*'([^']+)'/.exec(sql);
  assert.ok(text);
  assert.doesNotMatch(previewTemplate("invoice.issued", text[1], text[2]).body, /\{\{/);
});

test("invoice notice: a test invoice says so in the application and in the e-mail", () => switchedOn(async () => {
  await fresh();
  const event = issued();
  await applyMarketEvent({ ...event, payload: { ...event.payload, synthetic_test: true } }, recipients);
  assert.equal((await listInbox(account)).items[0].body, "[آزمایشی] number INV-1405-000007");
  await dispatchDue(providers, 20, port("payer@example.test"));
  assert.deepEqual(sent.map((m) => m.text), ["[آزمایشی] number INV-1405-000007"]);
}));

