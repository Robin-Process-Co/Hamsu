import { strict as assert } from "assert";
import { randomUUID } from "crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { createServer } from "http";
import type { AddressInfo } from "net";
import { tmpdir } from "os";
import { join } from "path";
import { test } from "../harness";
import { previewTemplate } from "../../src/admin/templates";
import { unreadCount, listInbox } from "../../src/center/inbox";
import { query } from "../../src/infra/db";
import { startAlertConsumer } from "../../src/infra/amqp";
import { marketNoticesEnabled } from "../../src/market/consumer";
import { applyMarketEvent, MARKET_EVENTS, replayDeferred } from "../../src/market/notices";
import { httpRecipientsPort, type RecipientsPort } from "../../src/market/recipients";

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
  participant_party_id: participant, organizer_party_id: organizer, reservation_expires_at: new Date(Date.now() + 86_400_000).toISOString(),
};

test("marketplace notices: every proposed text is a draft whose variables its preview knows", () => {
  const sql = readFileSync(join(__dirname, "../../flyway/sql/V22__market_notice_texts.sql"), "utf8");
  const rows = [...sql.matchAll(/\('(market\.[a-z_]+)', '([^']+)',\s*'([^']+)'\)/g)];
  assert.equal(rows.length, 7);
  assert.match(sql, /'draft'/);
  for (const [, key, subject, body] of rows) previewTemplate(key, subject, body);
});

test("marketplace notices: each account of the party once; a repeat adds nothing", async () => {
  await query("TRUNCATE in_app_inbox_item, delivery_attempt, notification_record, event_inbox, notification_template, market_deferred_event, market_closed_subject");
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

test("marketplace notices: an organizer's own cancellation and a passed deadline say nothing; a broken event is refused", async () => {
  assert.equal(await applyMarketEvent(envelope("opportunity.cancelled", { ...payload, cancelled_by: "organizer" }), recipients), "ignored");
  const late = { ...payload, reservation_expires_at: new Date(Date.now() - 1000).toISOString() };
  assert.equal(await applyMarketEvent(envelope("allocation.created", late), recipients), "ignored");
  await assert.rejects(applyMarketEvent(envelope("allocation.created", { ...payload, participant_party_id: "x" }), recipients));
  assert.ok(!MARKET_EVENTS.includes("fee.invoice_issued"));
});

test("marketplace notices: an event without recipients is kept and applied once when they can be read", async () => {
  const away: RecipientsPort = { accountsOf: async () => { throw new Error("away"); } };
  const event = envelope("allocation.finalized", payload);
  assert.equal(await applyMarketEvent(event, away), "deferred");
  assert.equal(await replayDeferred(recipients), 0, "not due yet");
  const due = () => query("UPDATE market_deferred_event SET next_attempt_at = clock_timestamp()");
  await due();
  assert.equal(await replayDeferred(away), 0);
  assert.equal((await query<{ attempts: number }>("SELECT attempts FROM market_deferred_event"))[0].attempts, 2);
  await due();
  assert.equal(await replayDeferred(recipients), 1);
  assert.equal((await query("SELECT 1 FROM market_deferred_event")).length, 0);
  assert.equal(await applyMarketEvent(event, recipients), "duplicate");
  const records = await query("SELECT 1 FROM notification_record WHERE correlation_event_id = $1", [event.event_id]);
  assert.ok(records.length > 0);
});

test("marketplace notices: a selection that arrives after its answer or cancellation is not shown", async () => {
  const ids = () => ({ ...payload, allocation_id: randomUUID(), opportunity_id: randomUUID() });
  const before = await unreadCount(account);
  // Swapped order: what closes the reservation is applied first, as when the selection was deferred.
  for (const type of ["allocation.confirmed", "allocation.finalized", "allocation.released"]) {
    const p = ids();
    await applyMarketEvent(envelope(type, p), recipients);
    assert.equal(await applyMarketEvent(envelope("allocation.created", p), recipients), "ignored", type);
  }
  const cancelled = ids();
  await applyMarketEvent(envelope("opportunity.cancelled", { ...cancelled, cancelled_by: "organizer" }), recipients);
  assert.equal(await applyMarketEvent(envelope("reserve.invited", cancelled), recipients), "ignored");
  assert.equal(await unreadCount(account), before);
  // Two consumers receive the same open selection: it is shown once.
  const event = envelope("allocation.created", ids());
  const both = await Promise.all([applyMarketEvent(event, recipients), applyMarketEvent(event, recipients)]);
  assert.deepEqual(both.sort(), ["duplicate", "notified"]);
  assert.equal(await unreadCount(account), before + 1);
});

test("marketplace notices: a deferred event that fails does not hold the others, and a pass has a time budget", async () => {
  await query("TRUNCATE market_deferred_event");
  const broken = envelope("allocation.finalized", { participant_party_id: "x" });
  const good = envelope("allocation.confirmed", payload);
  for (const [event, age] of [[broken, 2], [good, 1]] as const) {
    await query(
      `INSERT INTO market_deferred_event (event_id, event_type, envelope, next_attempt_at)
       VALUES ($1, $2, $3::jsonb, clock_timestamp() - make_interval(mins => $4))`,
      [event.event_id, event.event_type, JSON.stringify(event), age],
    );
  }
  assert.equal(await replayDeferred(recipients, 0), 0, "no time left");
  assert.equal(await replayDeferred(recipients), 1);
  const left = await query<{ event_id: string; attempts: number }>("SELECT event_id, attempts FROM market_deferred_event");
  assert.deepEqual(left, [{ event_id: broken.event_id, attempts: 2 }]);
});

test("marketplace notices: dual confirmation asks both sides, then the pending one, and never a side that answered", async () => {
  for (const key of ["result_winner", "result_organizer", "awaiting_you", "established"]) {
    await query(
      `INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body, published_at)
       VALUES ($1, 'in_app', 'fa-IR', 1, 'active', $2, 'text', now())`,
      [`confirmation.${key}`, key],
    );
  }
  const soon = new Date(Date.now() + 86_400_000).toISOString();
  const ids = () => ({ ...payload, allocation_id: randomUUID(), opportunity_id: randomUUID(), confirm_deadline: soon });
  const counts = async () => [await unreadCount(account), await unreadCount(owner)];
  let [winner, organizerSide] = await counts();

  const first = ids();
  await applyMarketEvent(envelope("allocation.created", first), recipients);
  assert.deepEqual(await counts(), [++winner, ++organizerSide]);
  await applyMarketEvent(envelope("allocation.side_confirmed", { ...first, side: "participant" }), recipients);
  assert.deepEqual(await counts(), [winner, ++organizerSide], "only the pending side is asked");
  await applyMarketEvent(envelope("allocation.established", first), recipients);
  assert.deepEqual(await counts(), [++winner, ++organizerSide]);

  // Swapped order: the organizer confirmed before the deferred result was applied.
  const swapped = ids();
  await applyMarketEvent(envelope("allocation.side_confirmed", { ...swapped, side: "organizer" }), recipients);
  assert.deepEqual(await counts(), [++winner, organizerSide]);
  await applyMarketEvent(envelope("allocation.created", swapped), recipients);
  assert.deepEqual(await counts(), [++winner, organizerSide], "the organizer is not asked again");

  const closed = ids();
  await applyMarketEvent(envelope("allocation.confirmation_suspended", closed), recipients);
  assert.equal(await applyMarketEvent(envelope("allocation.side_confirmed", { ...closed, side: "participant" }), recipients), "ignored");
  assert.equal(await applyMarketEvent(envelope("allocation.released", { ...closed, reason: "declined_by_participant" }), recipients), "ignored");
  await assert.rejects(applyMarketEvent(envelope("allocation.side_confirmed", { ...ids(), side: "x" }), recipients));
});

test("marketplace notices: a refused caller or an unreadable answer is a failure, never an empty list", async () => {
  const dir = mkdtempSync(join(tmpdir(), "market-"));
  writeFileSync(join(dir, "secret"), "synthetic");
  let answer: { status: number; body: string } = { status: 200, body: "" };
  const server = createServer((req, res) => {
    const token = req.url === "/token";
    res.writeHead(token ? 200 : answer.status, { "content-type": "application/json" });
    res.end(token ? JSON.stringify({ access_token: "t", expires_in: 60 }) : answer.body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  Object.assign(process.env, {
    IDENTITY_BASE_URL: base, SERVICE_TOKEN_URL: `${base}/token`,
    SERVICE_CLIENT_ID: "svc-notification-service", SERVICE_CLIENT_SECRET_FILE: join(dir, "secret"),
  });
  try {
    answer = { status: 200, body: JSON.stringify({ accounts: [{ userAccountId: account }] }) };
    assert.deepEqual(await httpRecipientsPort.accountsOf(participant), [account]);
    for (answer of [{ status: 401, body: "{}" }, { status: 200, body: "not json" }, { status: 200, body: "{}" }, { status: 200, body: '{"accounts":[{}]}' }]) {
      await assert.rejects(httpRecipientsPort.accountsOf(participant), /could not be read/);
    }
  } finally {
    for (const name of ["IDENTITY_BASE_URL", "SERVICE_TOKEN_URL", "SERVICE_CLIENT_ID", "SERVICE_CLIENT_SECRET_FILE"]) delete process.env[name];
    server.close();
    rmSync(dir, { recursive: true });
  }
});

test("marketplace notices: switched off by default; a broken event goes to the dead-letter queue", async () => {
  delete process.env.NOTIFICATION_MARKET_NOTICES_ENABLED;
  assert.equal(marketNoticesEnabled(), false);
  const url = process.env.RABBITMQ_URL;
  if (!url) throw new Error("RABBITMQ_URL is required");
  const amqp = require("amqplib");
  const connection = await amqp.connect(url);
  const channel = await connection.createConfirmChannel();
  const queue = `test.market.${randomUUID()}`;
  const stop = await startAlertConsumer(url, async (message) => { await applyMarketEvent(message, recipients); },
    { queue, keys: ["allocation.created"], onState: () => undefined });
  try {
    channel.publish("hamsu.domain", "allocation.created", Buffer.from(JSON.stringify({ event_type: "allocation.created" })));
    await channel.waitForConfirms();
    let dead = 0;
    for (let i = 0; i < 100 && !dead; i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      dead = (await channel.checkQueue(`${queue}.dlq`)).messageCount;
    }
    assert.equal(dead, 1);
  } finally {
    await stop();
    await channel.deleteQueue(queue);
    await channel.deleteQueue(`${queue}.dlq`);
    await connection.close();
  }
});

test("marketplace notices: a held window announces nothing until it starts; only a named disruption is called an extension", async () => {
  await query(
    `INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body, published_at)
     VALUES ('confirmation.deadline_extended', 'in_app', 'fa-IR', 1, 'active', 'extended', '{{deadline}}', now())`,
  );
  const soon = new Date(Date.now() + 86_400_000).toISOString();
  const held = { ...payload, allocation_id: randomUUID(), opportunity_id: randomUUID(), confirm_deadline: null, window_held: true };
  const counts = async () => [await unreadCount(account), await unreadCount(owner)];
  let [winner, organizerSide] = await counts();
  const newest = async () => (await listInbox(owner)).items[0].subject;

  assert.equal(await applyMarketEvent(envelope("allocation.created", held), recipients), "ignored");
  assert.equal(await applyMarketEvent(envelope("reserve.invited", held), recipients), "ignored");
  assert.deepEqual(await counts(), [winner, organizerSide]);
  await assert.rejects(applyMarketEvent(envelope("allocation.created", { ...held, window_held: false }), recipients));

  const opened = { ...held, window_held: undefined, confirm_deadline: soon, disruption_id: null, reason: "confirmation_not_available" };
  await applyMarketEvent(envelope("allocation.confirmation_deadline_extended", opened), recipients);
  assert.deepEqual(await counts(), [++winner, ++organizerSide]);
  assert.equal(await newest(), "result_organizer");

  // A side that has confirmed is not told about the moved end.
  await applyMarketEvent(envelope("allocation.side_confirmed", { ...opened, confirm_deadline: null, side: "participant" }), recipients);
  await applyMarketEvent(envelope("allocation.confirmation_deadline_extended", { ...opened, disruption_id: randomUUID() }), recipients);
  assert.deepEqual(await counts(), [winner, ++organizerSide]);
  assert.equal(await newest(), "extended");
});

test("marketplace notices: each approved text is one draft the preview accepts", async () => {
  const sql = readFileSync(join(__dirname, "../../flyway/sql/V27__approved_market_texts.sql"), "utf8");
  const rows = [...sql.matchAll(/\('((?:market|confirmation)\.[a-z_]+)', '([^']+)',\s*'([^']+)'\)/g)];
  assert.equal(rows.length, 14);
  for (const [, key, subject, body] of rows) previewTemplate(key, subject, body);
});

test("marketplace notices: review, closing, cancellation and automatic bidding reach the named party only", async () => {
  await query(
    `INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body, published_at)
     SELECT k, 'in_app', 'fa-IR', 100, 'active', k, CASE WHEN k = 'market.opportunity_rejected' THEN '{{reason}}' ELSE 'text' END, now()
       FROM unnest($1::text[]) AS k`,
    [["opportunity_approved", "opportunity_rejected", "competition_no_winner", "opportunity_cancelled", "offer_invalidated",
      "autobid_suspended", "autobid_resumed", "allocation_released"].map((k) => `market.${k}`)],
  );
  const counts = async () => [await unreadCount(account), await unreadCount(owner)];
  let [bidder, organizerSide] = await counts();
  const apply = (type: string, p: Record<string, unknown>) => applyMarketEvent(envelope(type, p), recipients);

  assert.equal(await apply("opportunity.approved", { ...payload, approvals: 1, required_approvals: 2 }), "ignored");
  assert.equal(await apply("opportunity.approved", { approvals: 2, required_approvals: 2 }), "ignored", "no organizer named");
  await apply("opportunity.approved", { ...payload, approvals: 2, required_approvals: 2 });
  await apply("competition.closed_no_winner", payload);
  await apply("opportunity.rejected", { ...payload, reason: "{{deadline}} نمونه" });
  organizerSide += 3;
  assert.deepEqual(await counts(), [bidder, organizerSide]);
  assert.equal((await listInbox(owner)).items[0].body, "{{deadline}} نمونه", "a reason is never expanded");

  await apply("competition.cancellation_recipients", { participant_party_ids: [participant] });
  await apply("offer.invalidated", payload);
  await apply("offer.autobid_suspended", payload);
  await apply("offer.autobid_resumed", payload);
  await apply("allocation.released", { ...payload, reason: "another" });
  bidder += 5;
  assert.deepEqual(await counts(), [bidder, organizerSide]);
  await assert.rejects(apply("competition.cancellation_recipients", { participant_party_ids: ["x"] }));
});
