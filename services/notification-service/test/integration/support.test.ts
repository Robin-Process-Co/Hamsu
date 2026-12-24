import { strict as assert } from "assert";
import { randomUUID } from "crypto";
import { test } from "../harness";
import { query } from "../../src/infra/db";
import * as support from "../../src/support/tickets";

const customer = randomUUID();
const colleague = randomUUID();
const operator = randomUUID();
const otherOperator = randomUUID();

async function open(): Promise<string> {
  await query("TRUNCATE support_attachment, customer_ticket_message, customer_ticket");
  return support.createTicket(customer, { subject: "پرسش", body: "سلام", clientKey: randomUUID() });
}
const view = (id: string, after?: string) =>
  support.ownConversation(customer, id, after) as Promise<{ status: string; messages: { seq: number; body: string; from: string }[] }>;

test("support: another account sees nothing; internal notes never reach the customer", async () => {
  const id = await open();
  await assert.rejects(support.ownConversation(colleague, id), /Not found/);
  await assert.rejects(support.customerReply(colleague, id, { body: "x", clientKey: randomUUID() }), /Not found/);
  assert.deepEqual(await support.listOwnTickets(colleague), []);
  await assert.rejects(support.operatorMessage(operator, id, { body: "x", clientKey: randomUUID() }), /Not found/);
  await support.assignTicket(operator, id, operator, 1);
  await assert.rejects(support.assignTicket(otherOperator, id, otherOperator, 1), /changed/);
  await assert.rejects(support.operatorMessage(otherOperator, id, { body: "x", clientKey: randomUUID() }), /Not found/);
  await support.operatorMessage(operator, id, { body: "note", clientKey: randomUUID(), internal: true });
  await support.operatorMessage(operator, id, { body: "پاسخ", clientKey: randomUUID() });
  const seen = await view(id);
  assert.deepEqual(seen.messages.map((m) => [m.from, m.body]), [["customer", "سلام"], ["operator", "پاسخ"]]);
  assert.equal(seen.status, "in_progress");
  assert.ok(!JSON.stringify(seen).includes(operator));
  assert.equal((await view(id, String(seen.messages[0].seq))).messages.length, 1);
});

test("support: repeated sends are stored once; transitions and versions are enforced", async () => {
  const id = await open();
  const clientKey = randomUUID();
  const ids = await Promise.all([1, 2, 3].map(() => support.customerReply(customer, id, { body: "دوباره", clientKey })));
  assert.equal(new Set(ids).size, 1);
  assert.equal((await view(id)).messages.length, 2);
  await support.assignTicket(operator, id, operator, 2);
  await assert.rejects(support.setTicketStatus(operator, id, "closed", 3), /not possible/);
  await assert.rejects(support.setTicketStatus(operator, id, "resolved", 1), /changed/);
  await support.setTicketStatus(operator, id, "resolved", 3);
  await assert.rejects(support.customerReply(customer, id, { body: "x", clientKey: randomUUID() }), /no longer/);
});
