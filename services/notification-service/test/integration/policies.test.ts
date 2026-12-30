/** Owner policies of D-178. Synthetic providers, storage, scanner and representation. */
import { strict as assert } from "assert";
import { randomBytes, randomUUID } from "crypto";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { test } from "../harness";
import { resetTemplates, syncEnvelope } from "../fixtures";
import { query } from "../../src/infra/db";
import { parseSyncAlert, SYNC_EVENTS } from "../../src/alerts/contract";
import { applySyncAlert, sendDueReminders } from "../../src/alerts/incidents";
import { listIncidents } from "../../src/admin/monitoring";
import { publishDraft, saveDraft } from "../../src/admin/templates";
import * as registry from "../../src/contacts/registry";
import { confirmVerification, requestVerification } from "../../src/contacts/verification";
import { dispatchDue } from "../../src/delivery/dispatcher";
import type { ChannelProvider, OutboundMessage, SendResult } from "../../src/delivery/providers";
import * as support from "../../src/support/tickets";
import { setRepresentation } from "../../src/support/representation";
import {
  issueDownload, readDownload, rescanDue, setAttachmentPorts, storeAttachment, type ScanResult,
} from "../../src/attachments/support-attachments";
import { MAX_FILE_BYTES } from "../../src/attachments/file-policy";
import { holdRestoredSends } from "../../src/ops/after-restore";
import { cleanClosedTickets, cleanDeliveryRecords, DOCUMENT_DELETION_APPROVED, permittedCleanups, placeHold, releaseHold } from "../../src/retention/retention";

const operator = randomUUID();
const second = randomUUID();
const apply = (envelope: unknown) => applySyncAlert(parseSyncAlert(envelope));
const accepted: SendResult = { outcome: "accepted", providerMessageId: "m" };

function fake(result: SendResult = accepted, during?: () => Promise<unknown>) {
  const sent: OutboundMessage[] = [];
  const provider: ChannelProvider = {
    name: "fake",
    send: async (message) => {
      sent.push(message);
      await during?.();
      return result;
    },
  };
  return { sent, provider };
}
const both = () => {
  const sms = fake();
  const email = fake();
  return { sms: sms.provider, email: email.provider, sent: () => [...sms.sent, ...email.sent] };
};

async function reset(): Promise<void> {
  const path = join(mkdtempSync(join(tmpdir(), "keys-")), "contact-keys.json");
  const key = () => randomBytes(32).toString("base64");
  writeFileSync(path, JSON.stringify({ active: "v1", keys: { v1: key() }, index: key() }));
  process.env.CONTACT_KEYS_FILE = path;
  process.env.NOTIFICATION_EMAIL_ENABLED = "true";
  delete process.env.CONTACT_VERIFICATION_ENABLED;
  await query(`TRUNCATE in_app_inbox_item, delivery_attempt, notification_record, incident, event_inbox, alert_route,
    recipient_group_member, recipient_group, operational_contact, communication_audit, customer_ticket,
    retention_hold, retention_run, support_upload_slot CASCADE`);
  await resetTemplates();
  setAttachmentPorts(null);
  setRepresentation(null);
}

async function recipient(verified = true): Promise<string> {
  const id = await registry.createContact(operator, { label: "on call", phone: "09120000001", email: "oncall@example.com" });
  if (verified) await query("UPDATE operational_contact SET phone_verified_at = now(), email_verified_at = now()");
  const group = await registry.createGroup(operator, "operations");
  await registry.setMembership(operator, group, id, true);
  for (const eventType of SYNC_EVENTS.filter((e) => e !== "config.sync_recovered")) {
    for (const channel of ["sms", "email"] as const) await registry.setRoute(operator, { eventType, groupId: group, channel, enabled: true });
  }
  return id;
}

const rows = (eventType: string) => query<{ channel: string; status: string; failure_code: string | null }>(
  "SELECT channel, status, failure_code FROM notification_record WHERE event_type = $1 ORDER BY channel", [eventType],
);
const statuses = async (eventType: string) => (await rows(eventType)).map((r) => [r.channel, r.status]);
const pastAnHour = () => query("UPDATE incident SET stale_at = now() - interval '61 minutes'");

test("reminder: one after 60 minutes, once across restarts, instances and redelivery", async () => {
  await reset();
  await recipient();
  const envelope = syncEnvelope("config.sync_stale");
  await apply(envelope);
  await query("UPDATE incident SET stale_at = now() - interval '59 minutes'");
  assert.equal(await sendDueReminders(), 0);
  await pastAnHour();
  const counts = await Promise.all([sendDueReminders(), sendDueReminders()]);
  assert.equal(counts[0] + counts[1], 1);
  await apply(envelope);
  assert.equal(await sendDueReminders(), 0);
  assert.deepEqual(await statuses("config.sync_reminder"), [["email", "pending"], ["in_app", "delivered"], ["sms", "pending"]]);
});

test("recovery: no reminder after it; queued alerts and reminder cancelled with history; three channels", async () => {
  await reset();
  await recipient();
  await apply(syncEnvelope("config.sync_stale"));
  await apply(syncEnvelope("config.sync_recovered"));
  await pastAnHour();
  assert.equal(await sendDueReminders(), 0);
  assert.deepEqual(await statuses("config.sync_stale"), [["email", "cancelled"], ["in_app", "delivered"], ["sms", "cancelled"]]);
  assert.deepEqual(await statuses("config.sync_recovered"), [["email", "pending"], ["in_app", "delivered"], ["sms", "pending"]]);
  const [cancelled] = await query<{ n: number }>("SELECT count(*)::int AS n FROM notification_record WHERE cancelled_at IS NOT NULL AND failure_code = 'SUPERSEDED_BY_RECOVERY'");
  assert.equal(cancelled.n, 2);

  await reset();
  await recipient();
  await apply(syncEnvelope("config.sync_stale"));
  await pastAnHour();
  await sendDueReminders();
  await apply(syncEnvelope("config.sync_recovered"));
  assert.deepEqual((await statuses("config.sync_reminder")).filter(([c]) => c !== "in_app"), [["email", "cancelled"], ["sms", "cancelled"]]);
});

test("cancellation: a recovery during a send keeps that outcome and stops the retry; unknown stays unknown", async () => {
  for (const [outcome, final] of [
    [accepted, "accepted"],
    [{ outcome: "unknown", errorCode: "TIMEOUT" }, "unknown"],
    [{ outcome: "refused", errorCode: "NO" }, "cancelled"],
  ] as const) {
    await reset();
    await recipient();
    delete process.env.NOTIFICATION_EMAIL_ENABLED;
    await apply(syncEnvelope("config.sync_stale"));
    const sms = fake(outcome, () => apply(syncEnvelope("config.sync_recovered")));
    await dispatchDue({ sms: sms.provider, email: fake().provider }, 1);
    await dispatchDue({ sms: fake().provider, email: fake().provider });
    assert.equal((await rows("config.sync_stale")).find((r) => r.channel === "sms")?.status, final);
  }
});

test("enabling email later releases no obsolete message", async () => {
  await reset();
  await recipient();
  delete process.env.NOTIFICATION_EMAIL_ENABLED;
  await apply(syncEnvelope("config.sync_stale"));
  await apply(syncEnvelope("config.sync_recovered"));
  process.env.NOTIFICATION_EMAIL_ENABLED = "true";
  const sms = fake();
  const email = fake();
  await dispatchDue({ sms: sms.provider, email: email.provider });
  assert.equal(email.sent.length, 1);
  assert.equal(sms.sent.length, 1);
  assert.deepEqual((await statuses("config.sync_stale")).filter(([c]) => c === "email"), [["email", "cancelled"]]);
});

test("before sending, route, verification and template approval are checked again", async () => {
  for (const [change, code] of [
    ["DELETE FROM alert_route", "RECIPIENT_NOT_ROUTED"],
    ["UPDATE operational_contact SET phone_verified_at = NULL, email_verified_at = NULL", "CONTACT_UNVERIFIED"],
    ["TRUNCATE notification_template", "TEMPLATE_NOT_APPROVED"],
  ]) {
    await reset();
    await recipient();
    await apply(syncEnvelope("config.sync_stale"));
    await query(change);
    const providers = both();
    await dispatchDue(providers);
    assert.equal(providers.sent().length, 0);
    assert.deepEqual((await rows("config.sync_stale")).filter((r) => r.channel !== "in_app").map((r) => r.failure_code), [code, code]);
  }
});

test("templates: drafts send nothing; no writer of a revision can publish it; published text is fixed", async () => {
  await reset();
  await recipient();
  await query("TRUNCATE notification_template");
  const ref = { templateKey: "config.sync_stale", channel: "sms" as const };
  const first = await saveDraft(operator, { ...ref, body: "a {{version_no}}", expectedVersion: 0 });
  await apply(syncEnvelope("config.sync_stale"));
  assert.ok((await rows("config.sync_stale")).every((r) => r.status === "failed" && r.failure_code === "TEMPLATE_NOT_APPROVED"));
  await assert.rejects(saveDraft(second, { ...ref, body: "b", expectedVersion: 0 }), /draft changed/);
  const edited = await saveDraft(second, { ...ref, body: "b", expectedVersion: first });
  await assert.rejects(publishDraft(operator, ref, edited), /writer/);
  await assert.rejects(publishDraft(second.toUpperCase(), ref, edited), /writer/);
  const approver = randomUUID();
  await assert.rejects(publishDraft(approver, ref, first), /no longer exists/);
  await publishDraft(approver, ref, edited);
  await assert.rejects(query("UPDATE notification_template SET body = 'x' WHERE version = $1", [edited]), /immutable/);
  await assert.rejects(query("DELETE FROM notification_template WHERE version = $1", [edited]), /immutable/);
});

test("verification: disabled by default; code is single use, limited, expiring and bound to the address", async () => {
  await reset();
  const contact = await recipient(false);
  const sms = fake();
  const providers = { sms: sms.provider, email: fake().provider };
  await assert.rejects(requestVerification(operator, contact, "sms", providers), /not activated/);
  process.env.CONTACT_VERIFICATION_ENABLED = "true";
  delete process.env.NOTIFICATION_EMAIL_ENABLED;
  await assert.rejects(requestVerification(operator, contact, "email", providers), /Email delivery is not activated/);
  const code = () => /\d{6}/.exec(sms.sent[sms.sent.length - 1].text)![0];
  await query("UPDATE notification_template SET status = 'retired' WHERE template_key = 'contact.verification'");
  await assert.rejects(requestVerification(operator, contact, "sms", providers), /not published/);
  assert.equal(sms.sent.length, 0);
  await resetTemplates();
  const wrong = () => (code() === "000000" ? "000001" : "000000");
  const later = () => query("UPDATE contact_verification SET created_at = created_at - interval '2 minutes'");

  const one = await requestVerification(operator, contact, "sms", providers);
  await assert.rejects(requestVerification(operator, contact, "sms", providers), /Wait before/);
  await assert.rejects(confirmVerification(operator, contact, one.verificationId, wrong()), /not verified/);
  await assert.rejects(confirmVerification(operator, randomUUID(), one.verificationId, code()), /Not found/);
  await confirmVerification(operator, contact, one.verificationId, code());
  await assert.rejects(confirmVerification(operator, contact, one.verificationId, code()), /not verified/);
  assert.equal((await registry.listContacts())[0].phoneVerified, true);
  const stored = JSON.stringify(await query("SELECT * FROM contact_verification"));
  assert.ok(!stored.includes(`"${code()}"`));
  // The code is in no delivery record and no audit entry.
  for (const table of ["notification_record", "delivery_attempt", "communication_audit"]) {
    const dump = await query(`SELECT * FROM ${table}`);
    assert.ok(!JSON.stringify(dump).includes(code()), table);
  }

  await later();
  const locked = await requestVerification(operator, contact, "sms", providers);
  for (let i = 0; i < 5; i++) await assert.rejects(confirmVerification(operator, contact, locked.verificationId, wrong()));
  await assert.rejects(confirmVerification(operator, contact, locked.verificationId, code()), /not verified/);

  await later();
  const expired = await requestVerification(operator, contact, "sms", providers);
  await query("UPDATE contact_verification SET expires_at = now() WHERE verification_id = $1", [expired.verificationId]);
  await assert.rejects(confirmVerification(operator, contact, expired.verificationId, code()), /not verified/);

  await later();
  const moved = await requestVerification(operator, contact, "sms", providers);
  const version = (await registry.listContacts())[0].version;
  await registry.updateContactAddress(operator, contact, { phone: "09120000002" }, version);
  assert.equal((await registry.listContacts())[0].phoneVerified, false);
  await assert.rejects(confirmVerification(operator, contact, moved.verificationId, code()), /not verified/);
});

test("verification: five minutes; a failed resend keeps the old code; only the requester, only once", async () => {
  await reset();
  const contact = await recipient(false);
  process.env.CONTACT_VERIFICATION_ENABLED = "true";
  const sms = fake();
  const providers = { sms: sms.provider, email: fake().provider };
  const code = () => /\d{6}/.exec(sms.sent[0].text)![0];
  const later = () => query("UPDATE contact_verification SET created_at = created_at - interval '2 minutes'");
  const first = await requestVerification(operator, contact, "sms", providers);
  const [{ minutes }] = await query<{ minutes: number }>(
    "SELECT round(EXTRACT(EPOCH FROM expires_at - created_at) / 60)::int AS minutes FROM contact_verification");
  assert.equal(minutes, 5);
  await later();
  const refused = fake({ outcome: "unavailable", errorCode: "DOWN" });
  await requestVerification(operator, contact, "sms", { sms: refused.provider, email: providers.email });
  await assert.rejects(confirmVerification(second, contact, first.verificationId, code()), /Not found/);
  const both = await Promise.allSettled([
    confirmVerification(operator, contact, first.verificationId, code()),
    confirmVerification(operator, contact, first.verificationId, code()),
  ]);
  assert.equal(both.filter((r) => r.status === "fulfilled").length, 1);
});

test("verification: five requests an hour per account and per address, also in parallel", async () => {
  await reset();
  const contact = await recipient(false);
  process.env.CONTACT_VERIFICATION_ENABLED = "true";
  const providers = { sms: fake().provider, email: fake().provider };
  const later = () => query("UPDATE contact_verification SET created_at = created_at - interval '2 minutes'");
  const parallel = await Promise.allSettled([1, 2, 3].map(() => requestVerification(operator, contact, "sms", providers)));
  assert.equal(parallel.filter((r) => r.status === "fulfilled").length, 1);
  // Four more by other accounts fill the address's hour.
  for (let i = 0; i < 4; i++) {
    await later();
    await requestVerification(randomUUID(), contact, "sms", providers);
  }
  await later();
  await assert.rejects(requestVerification(randomUUID(), contact, "sms", providers), /Wait before/);
  // The first account has four left, on other addresses.
  for (let i = 0; i < 4; i++) {
    const other = await registry.createContact(operator, { label: `c${i}`, phone: `0912000010${i}` });
    await requestVerification(operator, other, "sms", providers);
  }
  const last = await registry.createContact(operator, { label: "c9", phone: "09120000109" });
  await assert.rejects(requestVerification(operator, last, "sms", providers), /Wait before/);
});

test("delivery retention: 180 days after the final state; holds and unknown records stay", async () => {
  await reset();
  await recipient();
  await apply(syncEnvelope("config.sync_stale"));
  await query("UPDATE notification_record SET status = 'unknown' WHERE channel = 'sms'");
  await query("UPDATE notification_record SET updated_at = now() - interval '179 days'");
  assert.equal(await cleanDeliveryRecords(), 0);
  await query("UPDATE notification_record SET updated_at = now() - interval '181 days'");
  // email is still pending, so only the Admin notice is final.
  const [held] = await query<{ incident_id: string }>("SELECT incident_id FROM incident");
  const hold = await placeHold(operator, "incident", held.incident_id, "investigation");
  assert.equal(await cleanDeliveryRecords(), 0);
  await releaseHold(operator, hold);
  assert.equal(await cleanDeliveryRecords(1), 1);
  assert.equal(await cleanDeliveryRecords(), 0);
  assert.deepEqual((await statuses("config.sync_stale")).sort(), [["email", "pending"], ["sms", "unknown"]]);
});

const newTicket = (account: string, organizationRef?: string) =>
  support.createTicket(account, { subject: "s", body: "b", clientKey: randomUUID(), organizationRef });

async function resolvedTicket(customer: string): Promise<string> {
  const id = await newTicket(customer);
  await support.assignTicket(operator, id, operator, 1);
  await support.setTicketStatus(operator, id, "resolved", 2);
  return id;
}

test("reopening: within seven days of resolution, once, by an authorized account, with history", async () => {
  await reset();
  const at = new Date("2027-01-01T00:00:00Z");
  assert.ok(support.withinReopenWindow(at, new Date("2027-01-08T00:00:00.000Z")));
  assert.ok(!support.withinReopenWindow(at, new Date("2027-01-08T00:00:00.001Z")));
  const customer = randomUUID();
  const id = await resolvedTicket(customer);
  await assert.rejects(support.reopenTicket(randomUUID(), id, { reason: "r" }), /Not found/);
  await assert.rejects(support.reopenTicket(customer, id, {}), /reason/);
  const results = await Promise.allSettled([1, 2].map(() => support.reopenTicket(customer, id, { reason: "still broken" })));
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const seen = await support.operatorConversation(operator, id);
  assert.equal(seen.status, "in_progress");
  assert.deepEqual(seen.history.map((h) => (h as { action: string }).action), ["assign", "status", "reopen"]);

  const late = await resolvedTicket(customer);
  await query("UPDATE customer_ticket SET resolved_at = now() - interval '8 days' WHERE ticket_id = $1", [late]);
  await assert.rejects(support.reopenTicket(customer, late, { reason: "r" }), /new ticket/);
});

test("conversation: unread counts skip internal notes and follow the reader", async () => {
  await reset();
  const customer = randomUUID();
  const id = await newTicket(customer);
  await support.assignTicket(operator, id, operator, 1);
  await support.operatorMessage(operator, id, { body: "note", clientKey: randomUUID(), internal: true });
  await support.operatorMessage(operator, id, { body: "answer", clientKey: randomUUID() });
  assert.equal((await support.listOwnTickets(customer))[0].unread, 1);
  const last = (await support.ownConversation(customer, id)).messages.at(-1) as { seq: number };
  await support.markRead(customer, id, last.seq);
  await support.markRead(customer, id, 0);
  assert.equal((await support.listOwnTickets(customer))[0].unread, 0);
});

test("organization tickets: explicit access only, checked on every request, ended with representation", async () => {
  await reset();
  const [creator, colleague, organization] = [randomUUID(), randomUUID(), randomUUID()];
  await assert.rejects(newTicket(creator, organization), /cannot open/);
  const current = new Set([creator, colleague]);
  setRepresentation({ isCurrentRepresentative: async (account, ref) => ref === organization && current.has(account) });
  const id = await newTicket(creator, organization);
  await assert.rejects(support.ownConversation(colleague, id), /Not found/);
  assert.deepEqual(await support.listOwnTickets(colleague), []);
  await assert.rejects(support.setTicketAccess(operator, id, randomUUID(), true), /does not represent/);
  await support.setTicketAccess(operator, id, colleague, true);
  assert.equal((await support.listOwnTickets(colleague)).length, 1);
  await support.customerReply(colleague, id, { body: "x", clientKey: randomUUID() });
  await support.setTicketAccess(operator, id, colleague, false);
  await assert.rejects(support.ownConversation(colleague, id), /Not found/);
  current.delete(creator);
  await assert.rejects(support.ownConversation(creator, id), /Not found/);
  assert.deepEqual(await support.listOwnTickets(creator), []);
});

/** A readable PDF of one empty page; `padding` adds a comment of that length. */
function pdf(padding = 0): Buffer {
  const parts = ["%PDF-1.7\n", padding ? `%${"x".repeat(padding)}\n` : ""];
  const offsets: number[] = [];
  [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>",
  ].forEach((body, i) => {
    offsets.push(parts.join("").length);
    parts.push(`${i + 1} 0 obj\n${body}\nendobj\n`);
  });
  const start = parts.join("").length;
  const rows = offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("");
  parts.push(`xref\n0 4\n0000000000 65535 f \n${rows}trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  return Buffer.from(parts.join(""), "latin1");
}
const PDF = pdf();
const file = (bytes: Buffer = PDF, fileName = "a.pdf", contentType = "application/pdf") => ({ fileName, contentType, bytes });

function storage() {
  const objects = new Map<string, Buffer>();
  const state = {
    objects,
    scan: { verdict: "clean", signatureVersion: null } as ScanResult,
    wait: undefined as Promise<void> | undefined,
    failDelete: false,
    failPut: false,
    failScan: false,
  };
  setAttachmentPorts({
    put: async (key, bytes) => {
      await state.wait;
      if (state.failPut) throw new Error("storage away");
      objects.set(key, bytes);
    },
    get: async (key) => objects.get(key)!,
    delete: async (key) => {
      if (state.failDelete) throw new Error("storage away");
      objects.delete(key);
    },
    scan: async () => {
      if (state.failScan) throw new Error("scanner away");
      return state.scan;
    },
  });
  return state;
}

test("attachments: closed without storage; type, content and size are checked; five files per ticket", async () => {
  await reset();
  const customer = randomUUID();
  const id = await newTicket(customer);
  await assert.rejects(storeAttachment(customer, id, file()), /not available/);
  storage();
  await assert.rejects(storeAttachment(randomUUID(), id, file()), /Not found/);
  await assert.rejects(storeAttachment(customer, id, file(PDF, "a.exe")), /do not agree/);
  await assert.rejects(storeAttachment(customer, id, file(Buffer.from("MZ\x90\x00"))), /do not agree/);
  await assert.rejects(storeAttachment(customer, id, file(PDF, "a.png", "image/png")), /do not agree/);
  await assert.rejects(storeAttachment(customer, id, file(Buffer.from("%PDF-1.7 no document"))), /cannot be read/);
  await assert.rejects(storeAttachment(customer, id, file(PDF, `${"a".repeat(200)}.pdf`)), /200 characters/);
  // The offset written into the file grows with it, so the padding is corrected once.
  const sized = (n: number) => file(pdf(2 * n - 1000 - pdf(n - 1000).length));
  assert.equal(sized(MAX_FILE_BYTES).bytes.length, MAX_FILE_BYTES);
  await assert.rejects(storeAttachment(customer, id, sized(MAX_FILE_BYTES + 1)), /larger than the permitted size/);
  assert.equal((await storeAttachment(customer, id, sized(MAX_FILE_BYTES))).status, "clean");
  for (let i = 0; i < 3; i++) await storeAttachment(customer, id, file());
  const last = await Promise.allSettled([storeAttachment(customer, id, file()), storeAttachment(customer, id, file())]);
  assert.equal(last.filter((r) => r.status === "fulfilled").length, 1);
  await assert.rejects(storeAttachment(customer, id, file()), /five files/);
});

test("attachments: two uploads at once per account; an abandoned slot expires", async () => {
  await reset();
  const customer = randomUUID();
  const id = await newTicket(customer);
  const state = storage();
  let release!: () => void;
  state.wait = new Promise<void>((resolve) => (release = resolve));
  const running = [storeAttachment(customer, id, file()), storeAttachment(customer, id, file())];
  for (let i = 0; i < 100 && (await query("SELECT 1 FROM support_upload_slot")).length < 2; i++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  await assert.rejects(storeAttachment(customer, id, file()), /already running/);
  release();
  await Promise.all(running);
  assert.equal((await query("SELECT 1 FROM support_upload_slot")).length, 0);
  state.wait = undefined;
  await query("INSERT INTO support_upload_slot SELECT gen_random_uuid(), $1, now() FROM generate_series(1, 2)", [customer]);
  await storeAttachment(customer, id, file());
});

test("attachments: an unavailable storage keeps nothing; an unavailable scanner releases nothing", async () => {
  await reset();
  const customer = randomUUID();
  const id = await newTicket(customer);
  const state = storage();
  state.failPut = true;
  await assert.rejects(storeAttachment(customer, id, file()), /could not be stored/);
  assert.equal((await query("SELECT 1 FROM support_attachment")).length, 0);
  assert.equal((await query("SELECT 1 FROM support_upload_slot")).length, 0);
  state.failPut = false;
  state.failScan = true;
  const held = await storeAttachment(customer, id, file());
  assert.equal(held.status, "quarantined");
  await assert.rejects(issueDownload({ kind: "customer", id: customer }, held.id), /Not found/);
});

test("attachments: quarantine, rescan and downloads fail closed", async () => {
  await reset();
  const keyFile = join(mkdtempSync(join(tmpdir(), "dl-")), "key");
  writeFileSync(keyFile, "short");
  process.env.SUPPORT_DOWNLOAD_SIGNING_KEY_FILE = keyFile;
  const customer = randomUUID();
  const viewer = { kind: "customer" as const, id: customer };
  const id = await newTicket(customer);
  const state = storage();

  state.scan = { verdict: "infected", signatureVersion: null };
  const bad = await storeAttachment(customer, id, file());
  assert.equal(bad.status, "rejected");
  await assert.rejects(issueDownload(viewer, bad.id), /Not found/);

  state.scan = { verdict: "error", signatureVersion: null };
  const waiting = await storeAttachment(customer, id, file());
  assert.equal(waiting.status, "quarantined");
  await assert.rejects(issueDownload(viewer, waiting.id), /Not found/);
  state.scan = { verdict: "clean", signatureVersion: "1" };
  await query("UPDATE support_attachment SET rescan_claimed_at = NULL");
  assert.equal(await rescanDue(), 1);

  await assert.rejects(issueDownload(viewer, waiting.id), /not available/);
  writeFileSync(keyFile, `${"k".repeat(32)}\n`);
  const link = await issueDownload(viewer, waiting.id);
  assert.deepEqual((await readDownload(viewer, waiting.id, link.expires, link.signature)).bytes, PDF);
  await assert.rejects(readDownload(viewer, waiting.id, link.expires + 1, link.signature), /not valid/);
  const other = { kind: "customer" as const, id: randomUUID() };
  await assert.rejects(issueDownload(other, waiting.id), /Not found/);
  await assert.rejects(readDownload(other, waiting.id, link.expires, link.signature), /not valid/);
  await assert.rejects(issueDownload({ kind: "operator", id: operator }, waiting.id), /Not found/);
  const now = Date.now;
  Date.now = () => now() + 301_000;
  try {
    await assert.rejects(readDownload(viewer, waiting.id, link.expires, link.signature), /expired/);
  } finally {
    Date.now = now;
  }

  // Overdue after 30 days, and it stays blocked while the scanner is away.
  await query("UPDATE support_attachment SET scanned_at = now() - interval '31 days'");
  await assert.rejects(issueDownload(viewer, waiting.id), /security scan/);
  state.scan = { verdict: "error", signatureVersion: null };
  assert.equal(await rescanDue(), 1);
  assert.equal(await rescanDue(), 0);
  await assert.rejects(issueDownload(viewer, waiting.id), /security scan/);

  // New signatures make earlier verdicts due.
  state.scan = { verdict: "clean", signatureVersion: "1" };
  await query("UPDATE support_attachment SET scanned_at = now(), rescan_claimed_at = NULL");
  assert.equal(await rescanDue("1"), 0);
  state.scan = { verdict: "infected", signatureVersion: "2" };
  assert.equal(await rescanDue("2"), 1);
  await assert.rejects(issueDownload(viewer, waiting.id), /Not found/);
});

test("cleanup D-278: the switch alone never deletes a ticket or its files", () => {
  const before = process.env.RETENTION_CLEANUP_ENABLED;
  const names = (value: string | undefined) => {
    if (value === undefined) delete process.env.RETENTION_CLEANUP_ENABLED;
    else process.env.RETENTION_CLEANUP_ENABLED = value;
    return permittedCleanups().map(([name]) => name);
  };
  try {
    assert.equal(DOCUMENT_DELETION_APPROVED, false);
    assert.deepEqual([undefined, "false", "1", "true"].map(names), [[], [], [], ["delivery_retention"]]);
  } finally {
    if (before === undefined) delete process.env.RETENTION_CLEANUP_ENABLED;
    else process.env.RETENTION_CLEANUP_ENABLED = before;
  }
});

test("support retention: two years after closure; reopened and held tickets stay; storage failure loses nothing", async () => {
  await reset();
  const customer = randomUUID();
  const state = storage();
  const closed = async (age: string) => {
    const id = await newTicket(customer);
    await storeAttachment(customer, id, file());
    await support.assignTicket(operator, id, operator, 1);
    await support.setTicketStatus(operator, id, "resolved", 2);
    await support.setTicketStatus(operator, id, "closed", 3);
    await query("UPDATE customer_ticket SET closed_at = now() - $2::interval WHERE ticket_id = $1", [id, age]);
    return id;
  };
  await closed("2 years -1 day");
  const reopened = await closed("2 years 1 day");
  await support.reopenTicket(customer, reopened, { reason: "r" });
  const held = await closed("2 years 1 day");
  await placeHold(operator, "ticket", held, "legal");
  const due = await closed("2 years 1 day");

  setAttachmentPorts(null);
  assert.equal(await cleanClosedTickets(), 0);
  const restored = storage();
  for (const [key, bytes] of state.objects) restored.objects.set(key, bytes);
  restored.failDelete = true;
  await assert.rejects(cleanClosedTickets(), /storage away/);
  assert.equal((await query("SELECT 1 FROM customer_ticket")).length, 4);
  restored.failDelete = false;
  assert.equal(await cleanClosedTickets(), 1);
  assert.equal(await cleanClosedTickets(), 0);
  assert.equal((await query("SELECT 1 FROM customer_ticket WHERE ticket_id = $1", [due])).length, 0);
  assert.equal(restored.objects.size, 3);
});

// The owner's wording of 2026-12-25, typed here again so a change to the migration shows.
const APPROVED: Record<string, string> = {
  "config.sync_stale":
    "همسو: همگام‌سازی تنظیمات سرویس {{service_name}} از {{started_at}} با مشکل مواجه شده است. آخرین نسخه معتبر: {{version_no}}.",
  "config.sync_blocked":
    "همسو: به دلیل تداوم اختلال در همگام‌سازی تنظیمات سرویس {{service_name}}، انتشار فرصت‌های جدید و فعال‌سازی رقابت‌ها موقتاً متوقف شده است. آخرین نسخه معتبر: {{version_no}}.",
  "config.sync_reminder":
    "همسو: اختلال در همگام‌سازی تنظیمات سرویس {{service_name}} که از {{started_at}} آغاز شده، همچنان ادامه دارد. لطفاً وضعیت سرویس را بررسی کنید.",
  "config.sync_recovered":
    "همسو: اختلال در همگام‌سازی تنظیمات سرویس {{service_name}} در {{recovered_at}} برطرف شد. نسخه معتبر فعلی: {{version_no}}.",
};

test("approved wording: all four events render the exact text with separate start and recovery times", async () => {
  await reset();
  await recipient();
  for (const [key, body] of Object.entries(APPROVED)) {
    await query("UPDATE notification_template SET status = 'retired' WHERE template_key = $1", [key]);
    await query(
      `INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body, published_by, published_at)
       SELECT $1, c, 'fa-IR', 2, 'active', CASE WHEN c = 'sms' THEN NULL ELSE 'synthetic' END, $2, gen_random_uuid(), now()
         FROM unnest(ARRAY['in_app', 'email', 'sms']) AS c`,
      [key, body],
    );
  }
  const time = new Intl.DateTimeFormat("fa-IR", { timeZone: "Asia/Tehran", dateStyle: "short", timeStyle: "short" });
  const expected = (key: string) => APPROVED[key]
    .replace("{{service_name}}", "فرصت‌ها")
    .replace("{{version_no}}", "۷")
    .replace("{{started_at}}", time.format(new Date("2027-01-10T10:00:00.000Z")))
    .replace("{{recovered_at}}", time.format(new Date("2027-01-10T10:21:40.000Z")));
  const bodies = async (key: string) => [...new Set((await query<{ body: string }>(
    "SELECT body FROM notification_record WHERE event_type = $1", [key])).map((r) => r.body))];

  const service = { affected_service: "opportunity-service" };
  await apply(syncEnvelope("config.sync_stale", service));
  await apply(syncEnvelope("config.sync_blocked", service));
  await query("UPDATE incident SET stale_at = now() - interval '61 minutes'");
  await sendDueReminders();
  await apply(syncEnvelope("config.sync_recovered", service));
  for (const key of Object.keys(APPROVED)) assert.deepEqual(await bodies(key), [expected(key)]);
});

// The owner's competition-service wording of 2026-12-25, typed here again.
const TITLE = "اختلال پایدار در همگام‌سازی تنظیمات سرویس رقابت‌ها";
const SMS_TEXT = "همسو: همگام‌سازی تنظیمات سرویس رقابت‌ها بیش از ۱۵ دقیقه با اختلال مواجه شده است. این اختلال به‌خودی‌خود موجب توقف رقابت‌های جاری نمی‌شود. بررسی فنی ضروری است.";
const LONG_TEXT = "همگام‌سازی تنظیمات سرویس رقابت‌ها بیش از ۹۰۰ ثانیه با اختلال مواجه شده است. این رخداد به‌خودی‌خود موجب اعمال محدودیت عملیاتی در سرویس رقابت‌ها نمی‌شود. بررسی علت اختلال و بازیابی همگام‌سازی معتبر ضروری است.";

/** Publishes the seeded V10 drafts' words for this test only. */
async function publishUnrestricted(): Promise<void> {
  await query("UPDATE notification_template SET status = 'retired' WHERE template_key = 'config.sync_blocked.unrestricted'");
  await query(
    `INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body, published_by, published_at)
     SELECT 'config.sync_blocked.unrestricted', c, 'fa-IR', 2, 'active',
            CASE WHEN c = 'sms' THEN NULL ELSE $1 END, CASE WHEN c = 'sms' THEN $2 ELSE $3 END, gen_random_uuid(), now()
       FROM unnest(ARRAY['in_app', 'email', 'sms']) AS c`,
    [TITLE, SMS_TEXT, LONG_TEXT],
  );
}

const critical = () => query<{ channel: string; status: string; failure_code: string | null; subject: string | null; body: string }>(
  "SELECT channel, status, failure_code, subject, body FROM notification_record WHERE event_type = 'config.sync_blocked' ORDER BY channel");

test("competition outage: exact approved title, SMS and in-app/email text, no restriction claimed", async () => {
  await reset();
  await recipient();
  await publishUnrestricted();
  await apply(syncEnvelope("config.sync_blocked"));
  assert.deepEqual((await critical()).map((r) => [r.channel, r.subject, r.body]),
    [["email", TITLE, LONG_TEXT], ["in_app", TITLE, LONG_TEXT], ["sms", null, SMS_TEXT]]);
  const providers = both();
  await dispatchDue(providers);
  assert.deepEqual(providers.sent().map((m) => m.text).sort(), [LONG_TEXT, SMS_TEXT].sort());
});

test("competition outage: redelivery adds nothing; recovery cancels what is unsent; email off stays off", async () => {
  await reset();
  await recipient();
  await publishUnrestricted();
  const envelope = syncEnvelope("config.sync_blocked");
  await apply(envelope);
  assert.equal(await apply(envelope), "duplicate");
  assert.equal(await apply(syncEnvelope("config.sync_blocked")), "duplicate");
  delete process.env.NOTIFICATION_EMAIL_ENABLED;
  await apply(syncEnvelope("config.sync_recovered"));
  process.env.NOTIFICATION_EMAIL_ENABLED = "true";
  const providers = both();
  await dispatchDue(providers);
  assert.ok(providers.sent().every((m) => m.text !== LONG_TEXT && m.text !== SMS_TEXT));
  assert.deepEqual((await critical()).filter((r) => r.channel !== "in_app").map((r) => r.status), ["cancelled", "cancelled"]);
});

// The owner's single-operation wording of 2026-12-25, typed here again.
const SINGLE: [string, string, string, string, string][] = [
  ["opportunity.publication", "config.sync_blocked.publication",
    "توقف موقت انتشار فرصت‌های جدید",
    "همسو: به‌دلیل اختلال پایدار در همگام‌سازی تنظیمات، انتشار فرصت‌های جدید موقتاً متوقف شده است.",
    "به‌دلیل اختلال بیش از ۹۰۰ ثانیه در همگام‌سازی تنظیمات معتبر، انتشار فرصت‌های جدید موقتاً متوقف شده است. بررسی فنی و بازیابی همگام‌سازی ضروری است."],
  ["competition.activation", "config.sync_blocked.activation",
    "توقف موقت فعال‌سازی رقابت‌های جدید",
    "همسو: به‌دلیل اختلال پایدار در همگام‌سازی تنظیمات، فعال‌سازی رقابت‌های جدید موقتاً متوقف شده است.",
    "به‌دلیل اختلال بیش از ۹۰۰ ثانیه در همگام‌سازی تنظیمات معتبر، فعال‌سازی رقابت‌های جدید موقتاً متوقف شده است. بررسی فنی و بازیابی همگام‌سازی ضروری است."],
];

test("single restriction: the approved text of exactly that operation, on every channel", async () => {
  for (const [operation, key, title, sms, long] of SINGLE) {
    await reset();
    await recipient();
    await query("UPDATE notification_template SET status = 'retired' WHERE template_key = $1", [key]);
    await query(
      `INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body, published_by, published_at)
       SELECT $1, c, 'fa-IR', 2, 'active', CASE WHEN c = 'sms' THEN NULL ELSE $2 END, CASE WHEN c = 'sms' THEN $3 ELSE $4 END,
              gen_random_uuid(), now() FROM unnest(ARRAY['in_app', 'email', 'sms']) AS c`,
      [key, title, sms, long]);
    await apply(syncEnvelope("config.sync_blocked", { affected_service: "opportunity-service", restricted_operations: [operation] }));
    assert.deepEqual((await critical()).map((r) => [r.channel, r.subject, r.body]),
      [["email", title, long], ["in_app", title, long], ["sms", null, sms]]);
    const providers = both();
    await dispatchDue(providers);
    assert.deepEqual(providers.sent().map((m) => m.text).sort(), [long, sms].sort());
  }
});

test("restrictions: missing, invalid or contradicting lists are unknown and claim nothing", async () => {
  for (const [overrides, restricted] of [
    [{ affected_service: "opportunity-service", restricted_operations: [] }, false],
    [{ affected_service: "opportunity-service", restricted_operations: undefined }, null],
    [{ affected_service: "competition-service", restricted_operations: undefined }, null],
    [{ affected_service: "opportunity-service", restricted_operations: undefined, restriction_active: true }, null],
    [{ affected_service: "opportunity-service", restricted_operations: null }, null],
    [{ affected_service: "opportunity-service", restricted_operations: "opportunity.publication" }, null],
    [{ affected_service: "opportunity-service", restricted_operations: [1] }, null],
    [{ affected_service: "opportunity-service", restricted_operations: ["something.else"] }, null],
    [{ affected_service: "opportunity-service", restricted_operations: ["opportunity.publication", "opportunity.publication"] }, null],
    [{ affected_service: "opportunity-service", restricted_operations: ["opportunity.publication"], restriction_active: false }, null],
    [{ affected_service: "competition-service", restricted_operations: ["competition.activation"] }, null],
    [{ affected_service: "competition-service", restriction_active: true }, null],
  ] as const) {
    await reset();
    await recipient();
    await apply(syncEnvelope("config.sync_blocked", overrides));
    // An unknown restriction has its own text, unpublished here; an empty list of this service has none.
    const code = restricted === null ? "TEMPLATE_NOT_APPROVED" : "NO_APPROVED_TEXT";
    assert.ok((await critical()).every((r) => r.status === "failed" && r.failure_code === code && r.body === ""), JSON.stringify(overrides));
    const [incident] = (await listIncidents()) as { restricted: boolean | null; blockedAt: Date | null }[];
    assert.ok(incident.blockedAt);
    assert.equal(incident.restricted, restricted, JSON.stringify(overrides));
  }
});

test("restrictions: an unknown status keeps the incident and its warning and reminder", async () => {
  await reset();
  await recipient();
  await apply(syncEnvelope("config.sync_stale"));
  await apply(syncEnvelope("config.sync_blocked", { restricted_operations: undefined }));
  await pastAnHour();
  await sendDueReminders();
  const providers = both();
  await dispatchDue(providers);
  assert.equal(providers.sent().length, 4);
});

test("restrictions: a delayed or out-of-order critical event after recovery sends nothing", async () => {
  await reset();
  await recipient();
  await apply(syncEnvelope("config.sync_recovered", { affected_service: "opportunity-service" }));
  assert.equal(await apply(syncEnvelope("config.sync_blocked", { affected_service: "opportunity-service" })), "superseded");
  assert.equal(await apply(syncEnvelope("config.sync_blocked", { affected_service: "opportunity-service" })), "duplicate");
  assert.equal((await critical()).length, 0);
});

test("routing: operational recipients only for a confirmed restriction; recovery follows the incident", async () => {
  for (const [service, expected] of [["competition-service", 2], ["opportunity-service", 4]] as const) {
    await reset();
    await recipient();
    await query("DELETE FROM alert_route");
    const [technical] = (await registry.listContacts()).map((c) => c.contactId);
    const operations = await registry.createContact(operator, { label: "operations lead", phone: "09120000003", email: "lead@example.com" });
    await query("UPDATE operational_contact SET phone_verified_at = now(), email_verified_at = now()");
    for (const [name, contact, events] of [
      ["technical", technical, ["config.sync_stale", "config.sync_blocked"]],
      ["restrictions", operations, ["config.sync_blocked"]],
    ] as const) {
      const group = await registry.createGroup(operator, name);
      await registry.setMembership(operator, group, contact, true);
      for (const eventType of events) {
        for (const channel of ["sms", "email"] as const) await registry.setRoute(operator, { eventType, groupId: group, channel, enabled: true });
      }
    }
    await apply(syncEnvelope("config.sync_blocked", { affected_service: service }));
    await apply(syncEnvelope("config.sync_recovered", { affected_service: service }));
    const addressed = await query("SELECT 1 FROM notification_record WHERE event_type = 'config.sync_recovered' AND channel <> 'in_app' AND contact_id IS NOT NULL");
    assert.equal(addressed.length, expected, service);
    const providers = both();
    await dispatchDue(providers);
    assert.equal(providers.sent().length, expected, service);
  }
});

test("enabling email: expired, unrouted and superseded history stays unsent", async () => {
  for (const [change, code] of [
    ["UPDATE notification_record SET expires_at = now()", "TTL_EXPIRED"],
    ["DELETE FROM alert_route", "RECIPIENT_NOT_ROUTED"],
    ["UPDATE notification_template SET status = 'retired'", "TEMPLATE_SUPERSEDED"],
    ["UPDATE operational_contact SET active = false", "CONTACT_INACTIVE"],
  ]) {
    await reset();
    await recipient();
    delete process.env.NOTIFICATION_EMAIL_ENABLED;
    await apply(syncEnvelope("config.sync_stale"));
    await query(change);
    process.env.NOTIFICATION_EMAIL_ENABLED = "true";
    const providers = both();
    await dispatchDue(providers);
    assert.equal(providers.sent().length, 0, change);
    assert.deepEqual((await rows("config.sync_stale")).filter((r) => r.channel === "email").map((r) => r.failure_code), [code]);
  }
});

test("incident list: a restriction is reported only where the publisher refuses operations", async () => {
  for (const [overrides, restricted, operations] of [
    [{ affected_service: "competition-service" }, false, []],
    [{ affected_service: "opportunity-service" }, true, ["opportunity.publication", "competition.activation"]],
    [{ affected_service: "opportunity-service", restricted_operations: ["opportunity.publication"] }, true, ["opportunity.publication"]],
    [{ affected_service: "competition-service", restricted_operations: undefined }, null, null],
    [{ affected_service: "opportunity-service", restricted_operations: undefined }, null, null],
  ] as const) {
    await reset();
    await apply(syncEnvelope("config.sync_blocked", overrides));
    const [incident] = (await listIncidents()) as { restricted: boolean; restrictedOperations: string[] | null }[];
    assert.deepEqual([incident.restricted, incident.restrictedOperations], [restricted, operations]);
  }
});

test("queued delivery: superseded text, inactive contact and expiry each stop the send; unknown is not resent", async () => {
  for (const [change, status, code] of [
    ["UPDATE notification_template SET status = 'retired'", "failed", "TEMPLATE_SUPERSEDED"],
    ["UPDATE operational_contact SET active = false", "failed", "CONTACT_INACTIVE"],
    ["UPDATE recipient_group SET active = false", "failed", "RECIPIENT_NOT_ROUTED"],
    ["UPDATE notification_record SET expires_at = now() - interval '1 second' WHERE status = 'pending'", "expired", "TTL_EXPIRED"],
  ]) {
    await reset();
    await recipient();
    await apply(syncEnvelope("config.sync_stale"));
    await query(change);
    const providers = both();
    await dispatchDue(providers);
    assert.equal(providers.sent().length, 0, change);
    const external = (await rows("config.sync_stale")).filter((r) => r.channel !== "in_app");
    assert.deepEqual(external.map((r) => [r.status, r.failure_code]), [[status, code], [status, code]]);
  }
  await reset();
  await recipient();
  await apply(syncEnvelope("config.sync_stale"));
  const unknown: SendResult = { outcome: "unknown", errorCode: "TIMEOUT" };
  const sms = fake(unknown);
  const email = fake(unknown);
  const providers = { sms: sms.provider, email: email.provider };
  await dispatchDue(providers);
  await query("UPDATE notification_record SET next_attempt_at = now() - interval '1 hour'");
  await dispatchDue(providers);
  await apply(syncEnvelope("config.sync_stale"));
  await dispatchDue(providers);
  assert.equal(sms.sent.length + email.sent.length, 2);
});

test("after a restore: waiting records become unknown and nothing is sent or reminded", async () => {
  await reset();
  await recipient();
  await apply(syncEnvelope("config.sync_stale"));
  // One record was in flight when the backup was taken.
  await query("UPDATE notification_record SET status = 'sending', claimed_at = clock_timestamp() WHERE channel = 'sms'");
  const waiting = async () => (await query<{ n: number }>(
    "SELECT COUNT(*)::int AS n FROM notification_record WHERE channel <> 'in_app' AND status IN ('pending', 'sending')"))[0].n;
  assert.equal(await waiting(), 2);

  assert.deepEqual(await holdRestoredSends(false), { records: 2, codes: 0, reminders: 1 });
  assert.equal(await waiting(), 2, "a count changes nothing");
  assert.deepEqual(await holdRestoredSends(true), { records: 2, codes: 0, reminders: 1 });

  const providers = both();
  await query("UPDATE incident SET stale_at = clock_timestamp() - interval '2 hours'");
  await sendDueReminders();
  await dispatchDue(providers);
  assert.equal(providers.sent().length, 0);
  const rows = await query<{ status: string; failure_code: string }>(
    "SELECT status, failure_code FROM notification_record WHERE channel <> 'in_app'");
  assert.deepEqual(rows, [{ status: "unknown", failure_code: "RESTORED" }, { status: "unknown", failure_code: "RESTORED" }]);
  assert.deepEqual(await holdRestoredSends(true), { records: 0, codes: 0, reminders: 0 });
});
