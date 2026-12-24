import { strict as assert } from "assert";
import { randomUUID } from "crypto";
import { test } from "../harness";
import { query } from "../../src/infra/db";
import { PERMISSIONS, setAdminAuthority, type Permission } from "../../src/admin/authority";
import { AdminController } from "../../src/http/admin.controller";
import { forbidden } from "../../src/infra/errors";
import { downloadLink, setAttachmentPorts, storeAttachment } from "../../src/attachments/support-attachments";
import * as support from "../../src/support/tickets";

const api = new AdminController();
const operator = randomUUID();
/** A forged identity or permission header must change nothing. */
const req = { method: "POST", headers: { "x-admin-operator-id": operator, "x-admin-permission": PERMISSIONS.join(",") } };

/** Grants exactly one key, like a verified token that holds nothing else. */
const only = (key: Permission | null) => setAdminAuthority({
  authorize: async (_req, wanted) => {
    if (wanted !== key) throw forbidden("FORBIDDEN", "permission required");
    return { operatorId: operator };
  },
});

const calls: [Permission, () => Promise<unknown>][] = [
  ["communications:view", () => api.incidents(req, {})],
  ["communications:view", () => api.contacts(req)],
  ["communications:view", () => api.routes(req)],
  ["communications:view", () => api.templates(req)],
  ["communications:delivery_view", () => api.deliveries(req, {})],
  ["communications:delivery_retry", () => api.retry(req)],
  ["communications:recipients_manage", () => api.addContact(req, {})],
  ["communications:recipients_manage", () => api.activate(req, randomUUID(), {})],
  ["communications:recipients_manage", () => api.addGroup(req, {})],
  ["communications:recipients_manage", () => api.member(req, randomUUID(), {})],
  ["communications:channels_manage", () => api.route(req, {})],
  ["communications:templates_manage", () => api.draft(req, "config.sync_stale", "sms", {})],
  ["communications:templates_publish", () => api.publish(req, "config.sync_stale", "sms", {})],
  ["support:view", () => api.tickets(req)],
  ["support:view", () => api.ticket(req, randomUUID())],
  ["support:assign", () => api.unassigned(req)],
  ["support:assign", () => api.assign(req, randomUUID(), {})],
  ["support:handle", () => api.message(req, randomUUID(), {})],
  ["support:handle", () => api.status(req, randomUUID(), {})],
  ["support:reports_view", () => api.reports(req)],
];

test("admin: without a bound verifier every operation is refused, whatever the headers say", async () => {
  setAdminAuthority(null);
  for (const [, call] of calls) await assert.rejects(call(), /not available/);
});

test("admin: each operation needs its own key", async () => {
  only(null);
  for (const [, call] of calls) await assert.rejects(call(), /permission required/);
  for (const [key, call] of calls) {
    only(key);
    // Past authorization the call may still fail on its empty input, but never on permission.
    await call().catch((error: Error) => assert.doesNotMatch(error.message, /permission required|not available/));
  }
  only("communications:delivery_retry");
  await assert.rejects(api.retry(req), /no approved policy/);
  only("communications:templates_publish");
  await assert.rejects(api.publish(req, "config.sync_stale", "sms", { version: 2 }), /not activated/);
  setAdminAuthority(null);
});

test("attachments: fail closed, quarantine on scanner error, links only for clean and authorized", async () => {
  await query("TRUNCATE support_attachment, customer_ticket_message, customer_ticket");
  const customer = randomUUID();
  const ticket = await support.createTicket(customer, { subject: "s", body: "b", clientKey: randomUUID() });
  setAttachmentPorts(null);
  await assert.rejects(storeAttachment(customer, ticket, Buffer.from("a")), /not available/);
  let verdict: "clean" | "infected" | "error" = "error";
  setAttachmentPorts({
    put: async () => undefined,
    scan: async () => verdict,
    signedUrl: async (key, ttl) => `signed:${key}:${ttl}`,
  });
  await assert.rejects(storeAttachment(randomUUID(), ticket, Buffer.from("a")), /Not found/);
  for (const [outcome, status] of [["error", "quarantined"], ["infected", "rejected"]] as const) {
    verdict = outcome;
    const stored = await storeAttachment(customer, ticket, Buffer.from("a"));
    assert.equal(stored.status, status);
    await assert.rejects(downloadLink({ kind: "customer", id: customer }, stored.id), /Not found/);
  }
  verdict = "clean";
  const clean = await storeAttachment(customer, ticket, Buffer.from("a"));
  assert.match(await downloadLink({ kind: "customer", id: customer }, clean.id), /:300$/);
  await assert.rejects(downloadLink({ kind: "customer", id: randomUUID() }, clean.id), /Not found/);
  await assert.rejects(downloadLink({ kind: "operator", id: operator }, clean.id), /Not found/);
  await support.assignTicket(operator, ticket, operator, 1);
  assert.match(await downloadLink({ kind: "operator", id: operator }, clean.id), /^signed:/);
  setAttachmentPorts(null);
});
