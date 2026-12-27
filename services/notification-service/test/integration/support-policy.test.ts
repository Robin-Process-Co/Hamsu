import { strict as assert } from "assert";
import { randomUUID } from "crypto";
import { test } from "../harness";
import { createGroup, setGroupActive } from "../../src/contacts/registry";
import { query } from "../../src/infra/db";
import { DEFAULT_TARGETS } from "../../src/support/calendar";
import { recordEscalations, ticketEscalations } from "../../src/support/escalation";
import { publishPolicy, readPolicy, savePolicyDraft } from "../../src/support/policy";
import * as support from "../../src/support/tickets";

const [customer, author, publisher] = [randomUUID(), randomUUID(), randomUUID()];
const everyDay = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [String(d), [["00:00", "24:00"]]]));
const document = (critical: number, groupId: string | null = null) => ({
  timezone: "Asia/Tehran", week: everyDay, holidays: [],
  targets: { ...DEFAULT_TARGETS, critical: { firstResponseMinutes: critical, resolutionMinutes: null, clock: "business" } },
  categories: [{ key: "account", nameFa: "حساب", nameEn: "Account", active: true }],
  escalation: { atPercent: 50, groupId },
});
const open = () => support.createTicket(customer, { subject: "s", body: "b", clientKey: randomUUID() });
const row = async (id: string) => (await query<{
  sla_policy_version: number | null; minutes: number | null; priority: string; first_responded_at: Date | null;
}>(
  `SELECT sla_policy_version, priority, first_responded_at,
          ROUND(EXTRACT(EPOCH FROM first_response_due_at - created_at) / 60)::int AS minutes
     FROM customer_ticket WHERE ticket_id = $1`, [id],
))[0];
const classify = async (id: string, priority: string, category: string | null = null) => {
  const version = (await query<{ row_version: number }>("SELECT row_version FROM customer_ticket WHERE ticket_id = $1", [id]))[0].row_version;
  await support.classifyTicket(author, id, { priority, category }, version);
};

test("support policy: nothing is promised before publication; history keeps its version", async () => {
  await query("TRUNCATE customer_ticket, support_policy_version CASCADE");
  const before = await open();
  assert.equal((await row(before)).sla_policy_version, null);
  assert.equal((await row(before)).minutes, null);

  const first = await savePolicyDraft(author, document(30), 0);
  await assert.rejects(savePolicyDraft(author, document(30), 0), /draft changed/);
  await assert.rejects(publishPolicy(author, first), /Another operator/);
  await publishPolicy(publisher, first);
  const old = await open();
  assert.equal((await row(old)).minutes, 480);

  const second = await savePolicyDraft(author, document(10), 0);
  await publishPolicy(publisher, second);
  assert.equal((await readPolicy()).active?.version, second);
  // The older ticket is recounted under its own version, from its own creation.
  await classify(old, "critical", "account");
  assert.deepEqual([(await row(old)).sla_policy_version, (await row(old)).minutes], [first, 30]);
  const fresh = await open();
  await classify(fresh, "critical");
  assert.equal((await row(fresh)).minutes, 10);
  await assert.rejects(classify(fresh, "critical", "unknown_category"), /category/);
  await assert.rejects(query("UPDATE support_policy_version SET document = '{}' WHERE version = $1", [first]), /immutable/);
});

test("support policy: the first response is the first reply the customer can see", async () => {
  const id = await open();
  await support.assignTicket(author, id, author, 1);
  await support.operatorMessage(author, id, { body: "note", clientKey: randomUUID(), internal: true });
  assert.equal((await row(id)).first_responded_at, null);
  await support.operatorMessage(author, id, { body: "reply", clientKey: randomUUID() });
  const firstAt = (await row(id)).first_responded_at;
  assert.ok(firstAt);
  await support.operatorMessage(author, id, { body: "again", clientKey: randomUUID() });
  assert.deepEqual((await row(id)).first_responded_at, firstAt);
  const [mine] = (await support.listAssignedTickets(author)) as unknown as { firstResponse: { state: string } }[];
  assert.equal(mine.firstResponse.state, "met");
  assert.ok(!JSON.stringify(await support.ownConversation(customer, id)).includes("dueAt"));
});

test("support escalation: recorded once per level and due time; a late reply stays a breach", async () => {
  const id = await open();
  await query("TRUNCATE support_escalation");
  await query(
    `UPDATE customer_ticket SET first_response_at_risk_at = clock_timestamp() - interval '1 second',
            first_response_due_at = clock_timestamp() + interval '1 hour' WHERE ticket_id = $1`, [id],
  );
  await recordEscalations();
  await recordEscalations();
  const levels = async () => (await ticketEscalations(id) as { level: string; notification: string }[]);
  assert.deepEqual((await levels()).map((r) => [r.level, r.notification]), [["approaching", "not_enabled"]]);
  // Answered after the deadline while the worker was not running.
  await query(
    `UPDATE customer_ticket SET first_response_due_at = clock_timestamp() - interval '1 minute',
            first_responded_at = clock_timestamp() WHERE ticket_id = $1`, [id],
  );
  await recordEscalations();
  assert.equal((await levels()).filter((r) => r.level === "breached").length, 1);
  assert.equal(await recordEscalations(), 0);
});

test("support policy: a disabled group cannot be the escalation recipient", async () => {
  const group = await createGroup(author, `escalation ${randomUUID()}`);
  await setGroupActive(author, group, false);
  const version = await savePolicyDraft(author, document(30, group), 0);
  await assert.rejects(publishPolicy(publisher, version), /disabled/);
  await setGroupActive(author, group, true);
  await publishPolicy(publisher, version);
  await query("TRUNCATE customer_ticket, support_policy_version CASCADE");
});
