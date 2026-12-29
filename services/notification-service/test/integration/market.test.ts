import { strict as assert } from "assert";
import { randomUUID } from "crypto";
import { readFileSync } from "fs";
import { join } from "path";
import { test } from "../harness";
import { previewTemplate } from "../../src/admin/templates";
import { unreadCount, listInbox } from "../../src/center/inbox";
import { query } from "../../src/infra/db";
import { applyMarketEvent, MARKET_EVENTS } from "../../src/market/notices";
import type { RecipientsPort } from "../../src/market/recipients";

const participant = randomUUID();
const organizer = randomUUID();
const account = randomUUID();
const colleague = randomUUID();
const owner = randomUUID();
const recipients: RecipientsPort = {
  accountsOf: async (party) => (party === participant ? [account, colleague] : party === organizer ? [owner] : []),
};
const envelope = (eventType: string, payload: Record<string, unknown>, eventId: string = randomUUID()) =>
  ({ event_id: eventId, event_type: eventType, schema_version: 1, payload });
const payload = {
  participant_party_id: participant, organizer_party_id: organizer, reservation_expires_at: "2027-01-10T10:00:00Z",
};

test("marketplace notices: every proposed text is a draft whose variables its preview knows", () => {
  const sql = readFileSync(join(__dirname, "../../flyway/sql/V22__market_notice_texts.sql"), "utf8");
  const rows = [...sql.matchAll(/\('(market\.[a-z_]+)', '([^']+)',\s*'([^']+)'\)/g)];
  assert.equal(rows.length, 7);
  assert.match(sql, /'draft'/);
  for (const [, key, subject, body] of rows) previewTemplate(key, subject, body);
});

test("marketplace notices: each account of the party once; a repeat adds nothing", async () => {
  await query("TRUNCATE in_app_inbox_item, delivery_attempt, notification_record, event_inbox, notification_template");
  await query(
    `INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body, published_at)
     VALUES ('market.allocation_selected', 'in_app', 'fa-IR', 1, 'active', 's', 'until {{deadline}}', now())`,
  );
  const event = envelope("allocation.created", payload);
  assert.equal(await applyMarketEvent(event, recipients), "notified");
  assert.equal(await applyMarketEvent(event, recipients), "duplicate");
  assert.deepEqual([await unreadCount(account), await unreadCount(colleague), await unreadCount(owner)], [1, 1, 0]);
  assert.doesNotMatch((await listInbox(account)).items[0].body, /\{\{/);
});

test("marketplace notices: without an approved text or a recipient the record says why and nothing is shown", async () => {
  await applyMarketEvent(envelope("allocation.confirmed", payload), recipients);
  await applyMarketEvent(envelope("offer.autobid_stopped", { participant_party_id: randomUUID() }), recipients);
  const failed = await query<{ failure_code: string }>(
    "SELECT failure_code FROM notification_record WHERE status = 'failed' ORDER BY failure_code",
  );
  assert.deepEqual(failed.map((r) => r.failure_code), ["NO_RECIPIENT", "TEMPLATE_NOT_APPROVED"]);
  assert.equal(await unreadCount(owner), 0);
});

test("marketplace notices: an organizer's own cancellation is ignored; a broken or failed event is not taken as done", async () => {
  assert.equal(await applyMarketEvent(envelope("opportunity.cancelled", { ...payload, cancelled_by: "organizer" }), recipients), "ignored");
  await assert.rejects(applyMarketEvent(envelope("allocation.created", { ...payload, participant_party_id: "x" }), recipients));
  const event = envelope("allocation.finalized", payload);
  await assert.rejects(applyMarketEvent(event, { accountsOf: async () => { throw new Error("away"); } }));
  assert.equal(await applyMarketEvent(event, recipients), "notified");
  assert.ok(!MARKET_EVENTS.includes("fee.invoice_issued"));
});
