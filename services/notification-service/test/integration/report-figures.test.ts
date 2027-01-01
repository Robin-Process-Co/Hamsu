/** SIMULATED: synthetic records only. */
import { strict as assert } from "assert";
import { randomUUID } from "crypto";
import { test } from "../harness";
import { query } from "../../src/infra/db";
import { messageFigures, supportFigures } from "../../src/reports/figures";
import * as support from "../../src/support/tickets";

const DAY = { from: "2026-03-02", to: "2026-03-02" };
const NOON = "2026-03-02T10:00:00Z";
const clean = () => query("TRUNCATE customer_ticket, sms_access_code_send, in_app_inbox_item, delivery_attempt, notification_record CASCADE");

async function tickets(n: number, over: { createdAt?: string; status?: string; priority?: string; due?: string; responded?: string } = {}) {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const id = randomUUID();
    await query(
      `INSERT INTO customer_ticket (ticket_id, creator_account_id, subject, status, client_key, priority, created_at,
         first_response_due_at, first_responded_at)
       VALUES ($1, $2, 'synthetic', $3, $4, $5, $6, $7, $8)`,
      [id, randomUUID(), over.status ?? "new", randomUUID(), over.priority ?? "high", over.createdAt ?? NOON, over.due ?? null, over.responded ?? null],
    );
    ids.push(id);
  }
  return ids;
}
const counts = (rows: { count: number | string }[]) => rows.map((r) => r.count);

test("report figures: days are Tehran days, and a count from one to four is never exact", async () => {
  await clean();
  // 2026-03-02 in Tehran runs from 2026-03-01T20:30Z to just before 2026-03-02T20:30Z.
  await tickets(3, { createdAt: "2026-03-01T20:30:00Z" });
  await tickets(2, { createdAt: "2026-03-02T20:29:59Z" });
  await tickets(6, { createdAt: "2026-03-01T20:29:59Z" });
  await tickets(6, { createdAt: "2026-03-02T20:30:00Z" });
  assert.deepEqual(counts((await supportFigures(DAY)).opened), [5]);
  await tickets(4, { priority: "low" });
  const figures = await supportFigures(DAY);
  assert.deepEqual(figures.opened.map((r) => [r.priority, r.count]), [["high", 5], ["low", "<5"]]);
  assert.deepEqual(figures.smallGroups, { threshold: 5, status: "proposal" });
  assert.deepEqual(counts((await supportFigures({ ...DAY, priority: "low" })).opened), ["<5"]);
});

test("report figures: only a true count from one to four is hidden", async () => {
  await clean();
  await tickets(6, { due: "2026-03-02T11:00:00Z", responded: "2026-03-02T10:30:00Z" });
  await tickets(2, { status: "closed", due: "2026-03-02T11:00:00Z" });
  const all = await supportFigures(DAY);
  assert.deepEqual(all.response.map((r) => [r.due, r.onTime, r.withoutDeadline]), [[8, 6, 0]]);
  assert.deepEqual(counts(all.waiting), [6]);
  assert.deepEqual(counts((await supportFigures({ ...DAY, status: "new" })).opened), [6]);
  const closed = await supportFigures({ ...DAY, status: "closed" });
  assert.deepEqual(closed.response.map((r) => [r.due, r.onTime]), [["<5", 0]]);
  await clean();
  await tickets(5);
  await tickets(2, { priority: "low" });
  const figures = await supportFigures(DAY);
  assert.deepEqual(figures.response.map((r) => r.withoutDeadline), [5, "<5"]);
  assert.deepEqual(counts(figures.waiting), [5, "<5"]);
});

test("report figures: every closure and every reopening counts, whoever reopened", async () => {
  await clean();
  await query("TRUNCATE support_escalation CASCADE");
  const operator = randomUUID();
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Tehran" });
  for (let i = 0; i < 5; i++) {
    const customer = randomUUID();
    const id = await support.createTicket(customer, { subject: "s", body: "b", clientKey: randomUUID() });
    const version = async () => (await query<{ v: number }>("SELECT row_version AS v FROM customer_ticket WHERE ticket_id = $1", [id]))[0].v;
    const move = async (to: "in_progress" | "resolved" | "closed") => support.setTicketStatus(operator, id, to, await version());
    await support.assignTicket(operator, id, operator, await version());
    await move("resolved");
    await move("in_progress"); // reopened by the operator
    await move("resolved");
    await support.reopenTicket(customer, id, { reason: "again" }); // reopened by the customer
    await move("resolved");
    await move("closed");
    await support.reopenTicket(customer, id, { reason: "after closing" });
    await move("resolved");
    await move("closed");
  }
  const figures = await supportFigures({ from: today, to: today });
  assert.deepEqual([counts(figures.closed), counts(figures.reopened)], [[10], [15]]);
  const yesterday = new Date(Date.now() - 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Tehran" });
  const before = await supportFigures({ from: yesterday, to: yesterday });
  assert.deepEqual([before.closed, before.reopened], [[], []]);
});

test("report figures: messages and codes", async () => {
  await clean();
  for (const [status, delivery, n] of [["accepted", null, 5], ["accepted", "failed", 2], ["accepted", "delivered", 5]] as const) {
    for (let i = 0; i < n; i++) {
      const id = randomUUID();
      await query(
        `INSERT INTO notification_record (notification_id, class, event_type, dedupe_key, recipient_kind, channel, locale,
           template_version, body, status, delivery_state, expires_at, created_at)
         VALUES ($1, 'critical', 'synthetic', $4, 'none', 'sms', 'fa-IR', 1, 'synthetic text', $2, $3, now(), $5)`,
        [id, status, delivery, id, NOON],
      );
    }
  }
  await query(
    "INSERT INTO sms_access_code_send (message_key, recipient_masked, kind, outcome, created_at) VALUES ($1, '+98******0000', 'access_code', 'sending', $2)",
    [randomUUID(), NOON],
  );
  const messages = await messageFigures(DAY);
  assert.deepEqual(messages.messages.map((m) => [m.outcome, m.count]), [["accepted", 5], ["delivered", 5], ["failed", "<5"]]);
  assert.deepEqual(messages.codes, [{ kind: "access_code", outcome: "unknown", count: "<5" }]);
  assert.doesNotMatch(JSON.stringify(messages), /synthetic text|0000\*|\*\*0000/);
  const email = await messageFigures({ ...DAY, channel: "email" });
  assert.deepEqual([email.messages, email.codes], [[], null]);
});

test("report figures: a bad period or filter is refused", async () => {
  // 366 days are taken, 367 are not.
  await supportFigures({ from: "2028-01-01", to: "2028-12-31" });
  for (const bad of [{}, { from: "2026-03-02", to: "2026-03-01" }, { from: "2026-02-30", to: "2026-03-02" },
    { from: "2028-01-01", to: "2029-01-01" }, { from: "0000-01-01", to: "0000-01-02" }, { ...DAY, category: "a\u0000b" }]) {
    await assert.rejects(supportFigures(bad), (e: { code?: string }) => e.code === "VALIDATION_FAILED");
  }
});

test("report figures: an unknown category matches nothing, and the counts by status hide small groups too", async () => {
  await clean();
  await tickets(6);
  await tickets(2, { status: "closed" });
  const none = await supportFigures({ ...DAY, category: "no-such-category" });
  assert.deepEqual([none.opened, none.waiting, none.response], [[], [], []]);
  assert.deepEqual(await support.ticketCounts(), [
    { status: "closed", count: "<5", unassigned: "<5" }, { status: "new", count: 6, unassigned: 6 },
  ]);
});
