/** SIMULATED: synthetic records only. */
import { strict as assert } from "assert";
import { randomUUID } from "crypto";
import { test } from "../harness";
import { query } from "../../src/infra/db";
import { messageFigures, supportFigures } from "../../src/reports/figures";

const DAY = { from: "2026-03-02", to: "2026-03-02" };

async function ticket(createdAt: string, due: string | null, responded: string | null): Promise<void> {
  await query(
    `INSERT INTO customer_ticket (ticket_id, creator_account_id, subject, status, client_key, priority, created_at,
       first_response_due_at, first_responded_at)
     VALUES ($1, $2, 'synthetic', 'new', $3, 'high', $4, $5, $6)`,
    [randomUUID(), randomUUID(), randomUUID(), createdAt, due, responded],
  );
}

test("report figures: days are Tehran days, a ticket without a deadline is counted apart, and a bad period is refused", async () => {
  await query("TRUNCATE customer_ticket, sms_access_code_send, in_app_inbox_item, delivery_attempt, notification_record CASCADE");
  // 2026-03-02 in Tehran starts at 2026-03-01T20:30Z.
  await ticket("2026-03-01T20:30:00Z", "2026-03-01T22:00:00Z", "2026-03-01T21:00:00Z");
  await ticket("2026-03-02T10:00:00Z", "2026-03-02T11:00:00Z", "2026-03-02T12:00:00Z");
  await ticket("2026-03-02T10:00:00Z", null, null);
  await ticket("2026-03-01T20:29:59Z", null, null);
  const figures = await supportFigures(DAY);
  assert.deepEqual(figures.opened, [{ priority: "high", category: null, count: 3 }]);
  assert.deepEqual(figures.response, { due: 2, onTime: 1, withoutDeadline: 1 });
  assert.equal(figures.waiting.reduce((sum, w) => sum + w.count, 0), 4);
  assert.deepEqual((await supportFigures({ ...DAY, priority: "low" })).opened, []);

  for (const [status, delivery] of [["accepted", null], ["accepted", "failed"], ["accepted", "delivered"]]) {
    const id = randomUUID();
    await query(
      `INSERT INTO notification_record (notification_id, class, event_type, dedupe_key, recipient_kind, channel, locale,
         template_version, body, status, delivery_state, expires_at, created_at)
       VALUES ($1, 'critical', 'synthetic', $4, 'none', 'sms', 'fa-IR', 1, 'synthetic text', $2, $3, now(), '2026-03-02T10:00:00Z')`,
      [id, status, delivery, id],
    );
  }
  await query(
    "INSERT INTO sms_access_code_send (message_key, recipient_masked, kind, outcome, created_at) VALUES ($1, '+98******0000', 'access_code', 'accepted', '2026-03-02T10:00:00Z')",
    [randomUUID()],
  );
  const messages = await messageFigures(DAY);
  assert.deepEqual(messages.messages.map((m) => [m.outcome, m.count]), [["accepted", 1], ["delivered", 1], ["failed", 1]]);
  assert.deepEqual(messages.codes, [{ kind: "access_code", outcome: "accepted", count: 1 }]);
  assert.doesNotMatch(JSON.stringify(messages), /synthetic text|0000/);
  assert.deepEqual((await messageFigures({ ...DAY, channel: "email" })).messages, []);

  for (const bad of [{}, { from: "2026-03-02", to: "2026-03-01" }, { from: "2026-02-30", to: "2026-03-02" }, { from: "2025-01-01", to: "2026-03-02" }]) {
    await assert.rejects(supportFigures(bad), (e: { code?: string }) => e.code === "VALIDATION_FAILED");
  }
});
