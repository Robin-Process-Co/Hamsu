/** SIMULATED: synthetic tickets, contacts, texts and adapters. Nothing is delivered. */
import { strict as assert } from "assert";
import { randomBytes, randomUUID } from "crypto";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { test } from "../harness";
import * as registry from "../../src/contacts/registry";
import { dispatchDue } from "../../src/delivery/dispatcher";
import type { ChannelProvider } from "../../src/delivery/providers";
import { query } from "../../src/infra/db";
import { DEFAULT_TARGETS } from "../../src/support/calendar";
import { recordEscalations, sendEscalations, ticketEscalations } from "../../src/support/escalation";
import { publishPolicy, savePolicyDraft } from "../../src/support/policy";
import * as support from "../../src/support/tickets";

const [customer, author, publisher] = [randomUUID(), randomUUID(), randomUUID()];

test("support escalation message: off by default; once, to the policy's group; SMS only when critical", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "keys-")), "contact-keys.json");
  const key = () => randomBytes(32).toString("base64");
  writeFileSync(path, JSON.stringify({ active: "v1", keys: { v1: key() }, index: key() }));
  process.env.CONTACT_KEYS_FILE = path;
  await query(`TRUNCATE customer_ticket, support_policy_version, notification_record, delivery_attempt, operational_contact,
    recipient_group, recipient_group_member, notification_template CASCADE`);
  await query(
    `INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body, published_by, published_at)
     SELECT 'support.response_overdue', c, 'fa-IR', 1, 'active', CASE WHEN c = 'sms' THEN NULL ELSE 'synthetic' END,
            'synthetic {{reference}}', gen_random_uuid(), now() FROM unnest(ARRAY['in_app', 'email', 'sms']) AS c`,
  );
  const contact = await registry.createContact(author, { label: "on call", phone: "+989120000002", email: "desk@example.test" });
  await query("UPDATE operational_contact SET phone_verified_at = now(), email_verified_at = now()");
  const group = await registry.createGroup(author, "support-escalation-test");
  await registry.setMembership(author, group, contact, true);
  const week = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [String(d), [["00:00", "24:00"]]]));
  await publishPolicy(publisher, await savePolicyDraft(author, {
    timezone: "Asia/Tehran", week, holidays: [], targets: DEFAULT_TARGETS, categories: [], escalation: { atPercent: 50, groupId: group },
  }, 0));
  const overdue = async (priority: string) => {
    const id = await support.createTicket(customer, { subject: "s", body: "secret words", clientKey: randomUUID() });
    await query(
      `UPDATE customer_ticket SET priority = $2, first_response_at_risk_at = clock_timestamp() - interval '2 minutes',
              first_response_due_at = clock_timestamp() - interval '1 minute' WHERE ticket_id = $1`, [id, priority],
    );
    return id;
  };
  const ticket = await overdue("critical");
  await overdue("normal");
  await recordEscalations();
  assert.equal(await sendEscalations(), 0);

  process.env.SUPPORT_ESCALATION_MESSAGES_ENABLED = "true";
  try {
    assert.equal(await sendEscalations(), 2);
    assert.equal(await sendEscalations(), 0);
  } finally {
    delete process.env.SUPPORT_ESCALATION_MESSAGES_ENABLED;
  }
  const records = await query<{ channel: string; class: string; status: string; body: string }>(
    "SELECT channel, class, status, body FROM notification_record ORDER BY class, channel",
  );
  assert.deepEqual(records.map((r) => [r.class, r.channel, r.status]), [
    ["critical", "email", "pending"], ["critical", "in_app", "delivered"], ["critical", "sms", "pending"],
    ["non_critical", "email", "pending"], ["non_critical", "in_app", "delivered"],
  ]);
  assert.ok(records.every((r) => r.body.startsWith("synthetic T-") && !r.body.includes("secret")));
  const states = await ticketEscalations(ticket) as { level: string; notification: string }[];
  assert.equal(states.find((s) => s.level === "breached")?.notification, "pending");

  // The dispatcher accepts the policy's group as the route.
  const fake = (name: string): ChannelProvider => ({ name, send: async () => ({ outcome: "accepted", providerMessageId: null }) });
  process.env.NOTIFICATION_EMAIL_ENABLED = "true";
  try {
    await dispatchDue({ sms: fake("sms"), email: fake("email") });
  } finally {
    delete process.env.NOTIFICATION_EMAIL_ENABLED;
  }
  assert.deepEqual(
    await query("SELECT DISTINCT status FROM notification_record WHERE channel <> 'in_app'"), [{ status: "accepted" }],
  );
});

const sendingOn = async <T>(run: () => Promise<T>): Promise<T> => {
  process.env.SUPPORT_ESCALATION_MESSAGES_ENABLED = "true";
  try {
    return await run();
  } finally {
    delete process.env.SUPPORT_ESCALATION_MESSAGES_ENABLED;
  }
};

/** A published policy with `groupId` as its escalation group, no ticket and no message. */
async function fresh(publishText: boolean, groupMembers: "none" | "unverified") {
  const path = join(mkdtempSync(join(tmpdir(), "keys-")), "contact-keys.json");
  const key = () => randomBytes(32).toString("base64");
  writeFileSync(path, JSON.stringify({ active: "v1", keys: { v1: key() }, index: key() }));
  process.env.CONTACT_KEYS_FILE = path;
  await query(`TRUNCATE customer_ticket, support_policy_version, notification_record, delivery_attempt, operational_contact,
    recipient_group, recipient_group_member, notification_template CASCADE`);
  if (publishText) {
    await query(
      `INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body, published_by, published_at)
       SELECT 'support.response_overdue', c, 'fa-IR', 1, 'active', CASE WHEN c = 'sms' THEN NULL ELSE 'synthetic' END,
              'synthetic {{reference}}', gen_random_uuid(), now() FROM unnest(ARRAY['in_app', 'email', 'sms']) AS c`,
    );
  }
  const group = await registry.createGroup(author, "support-escalation-test");
  if (groupMembers === "unverified") {
    const contact = await registry.createContact(author, { label: "on call", phone: "+989120000003", email: "other@example.test" });
    await registry.setMembership(author, group, contact, true);
  }
  const week = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [String(d), [["00:00", "24:00"]]]));
  await publishPolicy(publisher, await savePolicyDraft(author, {
    timezone: "Asia/Tehran", week, holidays: [], targets: DEFAULT_TARGETS, categories: [], escalation: { atPercent: 50, groupId: group },
  }, 0));
}

async function breached(): Promise<string> {
  const id = await support.createTicket(customer, { subject: "s", body: "b", clientKey: randomUUID() });
  await query(
    `UPDATE customer_ticket SET first_response_at_risk_at = clock_timestamp() - interval '2 minutes',
            first_response_due_at = clock_timestamp() - interval '1 minute' WHERE ticket_id = $1`, [id]);
  await recordEscalations();
  return id;
}

const emails = () => query<{ status: string; code: string | null }>(
  "SELECT status, failure_code AS code FROM notification_record WHERE channel = 'email'");

test("support escalation message: an answered ticket, a moved deadline and an old breach are not announced", async () => {
  await fresh(true, "none");
  const answered = await breached();
  await query("UPDATE customer_ticket SET first_responded_at = clock_timestamp() WHERE ticket_id = $1", [answered]);
  const moved = await breached();
  await query("UPDATE customer_ticket SET first_response_due_at = clock_timestamp() + interval '1 day' WHERE ticket_id = $1", [moved]);
  const old = await breached();
  await query("UPDATE support_escalation SET recorded_at = clock_timestamp() - interval '25 hours' WHERE ticket_id = $1", [old]);
  assert.equal(await sendingOn(sendEscalations), 0);
});

test("support escalation message: no recipient, an unverified one and an unpublished text are failures", async () => {
  for (const [publishText, members, code] of [
    [true, "none", "NO_RECIPIENT"], [true, "unverified", "CONTACT_UNVERIFIED"], [false, "none", "NO_RECIPIENT"],
  ] as const) {
    await fresh(publishText, members);
    const id = await breached();
    assert.equal(await sendingOn(sendEscalations), 1);
    assert.deepEqual(await emails(), [{ status: "failed", code }]);
    if (!publishText) {
      assert.deepEqual(await query("SELECT failure_code AS code FROM notification_record WHERE channel = 'in_app'"),
        [{ code: "TEMPLATE_NOT_APPROVED" }]);
    }
    const states = await ticketEscalations(id) as { level: string; notification: string }[];
    assert.equal(states.find((s) => s.level === "breached")?.notification, "failed");
  }
});

test("support escalation message: a response after queuing cancels what has not left", async () => {
  await fresh(true, "unverified");
  await query("UPDATE operational_contact SET email_verified_at = now()");
  const id = await breached();
  await sendingOn(sendEscalations);
  await query("UPDATE customer_ticket SET first_responded_at = clock_timestamp() WHERE ticket_id = $1", [id]);
  let calls = 0;
  const fake = (name: string): ChannelProvider => ({ name, send: async () => { calls++; return { outcome: "accepted", providerMessageId: null }; } });
  process.env.NOTIFICATION_EMAIL_ENABLED = "true";
  try {
    await dispatchDue({ sms: fake("sms"), email: fake("email") });
  } finally {
    delete process.env.NOTIFICATION_EMAIL_ENABLED;
  }
  assert.equal(calls, 0);
  assert.deepEqual(await emails(), [{ status: "cancelled", code: "TICKET_NO_LONGER_OVERDUE" }]);
});
