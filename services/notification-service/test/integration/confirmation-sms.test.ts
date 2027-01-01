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

test("account answers: nothing leaves without an explicit yes", () => {
  const sms = "+989120000000";
  assert.deepEqual(
    [{ address: sms }, { address: sms, smsAllowed: false }, { address: sms, smsAllowed: true }].map((body) => addressFrom("sms", body)),
    [false, false, sms],
  );
  const address = "a@example.test";
  assert.deepEqual(
    [{ address }, { address, emailAllowed: true }, { address, emailAllowed: false, testAccount: false },
      { address, emailAllowed: true, testAccount: false }, { address, emailAllowed: true, testAccount: true }]
      .map((body) => addressFrom("email", body)),
    [false, false, false, address, { testMailbox: address }],
  );
});

const sending = (sent: Array<{ to: string; text: string }>) => ({
  sms: { name: "sms", send: async (m: { to: string; text: string }) => { sent.push(m); return { outcome: "accepted", providerMessageId: randomUUID() }; } },
  email: { name: "email", send: async (m: { to: string; text: string }) => { sent.push(m); return { outcome: "accepted", providerMessageId: randomUUID() }; } },
}) as unknown as Providers;
const answering = (addressOf: AccountContactPort["addressOf"]): AccountContactPort => ({ accountsOf: recipients.accountsOf, addressOf });
const outcomes = async () => (await query<{ status: string; failure_code: string | null }>(
  "SELECT status, failure_code FROM notification_record WHERE channel <> 'in_app'",
)).map((r) => `${r.status}:${r.failure_code}`).sort();

/** One result announced with the SMS switch on, then whatever `before` changes, then one pass. */
async function announcedThen(before: () => Promise<unknown>, port: AccountContactPort, event = announced()) {
  process.env.NOTIFICATION_CONFIRMATION_SMS_NOTICES_ENABLED = "true";
  const sent: Array<{ to: string; text: string }> = [];
  try {
    await fresh();
    await applyMarketEvent(event, recipients);
    await before();
    await dispatchDue(sending(sent), 20, port);
  } finally {
    delete process.env.NOTIFICATION_CONFIRMATION_SMS_NOTICES_ENABLED;
  }
  return sent;
}
const mobile = answering(async () => "+989120000000");

test("result SMS: it expires at the deadline it names, not a day later", async () => {
  const event = announced();
  event.payload.confirm_deadline = new Date(Date.now() + 3_600_000).toISOString();
  await announcedThen(async () => undefined, mobile, event);
  const rows = await query<{ at: Date }>("SELECT expires_at AS at FROM notification_record WHERE channel = 'sms'");
  assert.deepEqual(rows.map((r) => r.at.toISOString()), [event.payload.confirm_deadline, event.payload.confirm_deadline]);
});

test("result SMS: a side that has answered, and a closed reservation, get none", async () => {
  const event = announced();
  const answered = () => applyMarketEvent({
    event_id: randomUUID(), event_type: "allocation.side_confirmed", schema_version: 1,
    payload: { ...event.payload, side: "participant", confirm_deadline: null },
  }, recipients);
  assert.equal((await announcedThen(answered, mobile, event)).length, 1);
  assert.deepEqual(await outcomes(), ["accepted:null", "cancelled:CONFIRMATION_NO_LONGER_OPEN"]);
  const closed = announced();
  const released = () => query("INSERT INTO market_closed_subject (subject_id) VALUES ($1)", [closed.payload.allocation_id]);
  assert.equal((await announcedThen(released, mobile, closed)).length, 0);
});

test("result SMS: a text replaced after queuing, and an account identity does not allow, send nothing", async () => {
  const superseded = () => query("UPDATE notification_template SET status = 'retired' WHERE channel = 'sms'");
  assert.equal((await announcedThen(superseded, mobile)).length, 0);
  assert.deepEqual(await outcomes(), ["failed:TEMPLATE_SUPERSEDED", "failed:TEMPLATE_SUPERSEDED"]);
  assert.equal((await announcedThen(async () => undefined, answering(async () => false))).length, 0);
  assert.deepEqual(await outcomes(), ["failed:SMS_NOT_ALLOWED_FOR_ACCOUNT", "failed:SMS_NOT_ALLOWED_FOR_ACCOUNT"]);
});

test("result SMS: two accounts of one party are each told", async () => {
  const two = [randomUUID(), randomUUID()];
  const one = accounts.get(participant)!;
  recipients.accountsOf = async (party) => (party === participant ? two : [accounts.get(party)!]);
  try {
    const port = answering(async (account) => (two.includes(account) ? `+98912000000${two.indexOf(account)}` : "+989130000000"));
    const sent = await announcedThen(async () => undefined, { ...port, accountsOf: recipients.accountsOf });
    assert.deepEqual(sent.map((m) => m.to).sort(), ["+989120000000", "+989120000001", "+989130000000"]);
  } finally {
    recipients.accountsOf = async (party) => [party === participant ? one : accounts.get(party)!];
  }
});

test("test mailbox: marked, bounded per day, and nothing without a configured bound", async () => {
  const port = answering(async () => ({ testMailbox: "test@example.test" }));
  const pass = async (limit?: string) => {
    const sent: Array<{ to: string; text: string }> = [];
    await fresh();
    await query(
      `INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body, published_at)
       VALUES ('confirmation.established', 'email', 'fa-IR', 1, 'active', 's', 'recorded', now()),
              ('confirmation.established', 'in_app', 'fa-IR', 1, 'active', 's', 'recorded', now())`,
    );
    process.env.NOTIFICATION_CONFIRMATION_EMAIL_NOTICES_ENABLED = "true";
    process.env.NOTIFICATION_EMAIL_ENABLED = "true";
    if (limit) process.env.NOTIFICATION_TEST_EMAIL_DAILY_LIMIT = limit;
    try {
      await applyMarketEvent({
        event_id: randomUUID(), event_type: "allocation.established", schema_version: 1,
        payload: { allocation_id: randomUUID(), participant_party_id: participant, organizer_party_id: organizer },
      }, recipients);
      await dispatchDue(sending(sent), 20, port);
    } finally {
      delete process.env.NOTIFICATION_CONFIRMATION_EMAIL_NOTICES_ENABLED;
      delete process.env.NOTIFICATION_EMAIL_ENABLED;
      delete process.env.NOTIFICATION_TEST_EMAIL_DAILY_LIMIT;
    }
    return sent;
  };
  assert.deepEqual((await pass("1")).map((m) => m.text), ["[آزمایشی] recorded"]);
  assert.deepEqual(await outcomes(), ["accepted:null", "failed:TEST_EMAIL_LIMIT"]);
  assert.equal((await pass()).length, 0);
});

test("result notices: a marked or unknown test is labelled, in the application and the SMS; false is not", async () => {
  process.env.NOTIFICATION_CONFIRMATION_SMS_NOTICES_ENABLED = "true";
  try {
    for (const [mark, labelled] of [[true, true], [null, true], [false, false]] as const) {
      await fresh();
      const event = announced();
      await applyMarketEvent({ ...event, payload: { ...event.payload, synthetic_test: mark } }, recipients);
      const rows = await query<{ body: string }>("SELECT body FROM notification_record");
      assert.equal(rows.length, 4, String(mark));
      assert.ok(rows.every((r) => r.body.startsWith("[آزمایشی] ") === labelled), String(mark));
    }
  } finally {
    delete process.env.NOTIFICATION_CONFIRMATION_SMS_NOTICES_ENABLED;
  }
});

test("test notices: every path of a marked event is labelled; an event without the field is not", async () => {
  const parties = { participant_party_id: participant, organizer_party_id: organizer };
  const deadline = new Date(Date.now() + 86_400_000).toISOString();
  const held = { ...parties, confirm_deadline: deadline };
  const paths: Array<[string, Record<string, unknown>, number]> = [
    ["allocation.created", held, 2],
    ["reserve.invited", held, 2],
    ["allocation.side_confirmed", { ...held, side: "participant" }, 1],
    ["allocation.confirmation_deadline_extended", { ...held, disruption_id: randomUUID() }, 2],
    ["allocation.confirmed", parties, 1],
    ["allocation.finalized", parties, 2],
    ["allocation.released", { ...parties, reason: "response_deadline_expired" }, 1],
    ["allocation.released", { ...parties, reason: "cancelled_by_organizer" }, 1],
    ["allocation.confirmation_suspended", parties, 1],
  ];
  await fresh();
  await query("TRUNCATE notification_template");
  await query(
    `INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body, published_at)
     SELECT k, 'in_app', 'fa-IR', 1, 'active', 's', 'text', now() FROM unnest($1::text[]) AS t(k)`,
    [["confirmation.result_winner", "confirmation.result_organizer", "confirmation.awaiting_you",
      "confirmation.deadline_extended", "market.allocation_confirmed", "market.allocation_finalized",
      "confirmation.lapsed", "market.allocation_released", "confirmation.suspended"]],
  );
  for (const [type, payload, count] of paths) {
    for (const [mark, expected] of [[{ synthetic_test: true }, "[آزمایشی] text"], [{}, "text"]] as const) {
      await query("TRUNCATE in_app_inbox_item, delivery_attempt, notification_record");
      await applyMarketEvent({
        event_id: randomUUID(), event_type: type, schema_version: 1,
        payload: { ...payload, allocation_id: randomUUID(), opportunity_id: randomUUID(), ...mark },
      }, recipients);
      const rows = await query<{ body: string }>("SELECT body FROM notification_record");
      assert.deepEqual(rows.map((r) => r.body), Array(count).fill(expected), `${type} ${JSON.stringify(mark)}`);
    }
  }
});

test("test notices: an event without a mark is labelled by its recipient, and waits when that cannot be read", async () => {
  await fresh();
  await query("TRUNCATE notification_template");
  await query(
    `INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body, published_at)
     VALUES ('market.opportunity_approved', 'in_app', 'fa-IR', 1, 'active', 's', 'text', now())`,
  );
  const approved = () => ({
    event_id: randomUUID(), event_type: "opportunity.approved", schema_version: 1,
    payload: { organizer_party_id: organizer, approvals: 1, required_approvals: 1 },
  });
  for (const [isTest, expected] of [[true, "[آزمایشی] text"], [false, "text"]] as const) {
    await query("TRUNCATE in_app_inbox_item, delivery_attempt, notification_record");
    const testAccountsOf = async (ids: string[]) => (isTest ? ids : []);
    await applyMarketEvent(approved(), { ...recipients, testAccountsOf });
    assert.deepEqual((await query<{ body: string }>("SELECT body FROM notification_record")).map((r) => r.body), [expected]);
  }
  await query("TRUNCATE in_app_inbox_item, delivery_attempt, notification_record");
  const unread = { ...recipients, testAccountsOf: async () => { throw new Error("no answer"); } };
  assert.equal(await applyMarketEvent(approved(), unread), "deferred");
  assert.equal((await query("SELECT 1 FROM notification_record")).length, 0);
  await query("TRUNCATE market_deferred_event");
  // In development and production nothing is asked.
  process.env.HAMSU_APP_ENV = "production";
  try {
    assert.equal(await applyMarketEvent(approved(), unread), "notified");
  } finally {
    delete process.env.HAMSU_APP_ENV;
  }
});

