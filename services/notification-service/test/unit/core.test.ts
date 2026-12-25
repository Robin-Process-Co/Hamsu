import { strict as assert } from "assert";
import { randomBytes, randomUUID } from "crypto";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { test } from "../harness";
import { ContractViolation, parseSyncAlert } from "../../src/alerts/contract";
import { contactIndex, ContactKeysUnavailable, openContact, sealContact } from "../../src/contacts/crypto";
import { maskEmail, maskPhone, normalizeEmail, normalizePhone } from "../../src/contacts/normalize";
import { classifySmtpError, smtpTransportOptions } from "../../src/delivery/email";
import { substitute } from "../../src/delivery/templates";
import { createMagfaSms } from "../../src/delivery/magfa";
import { syncEnvelope } from "../fixtures";
import { smsContract, syntheticSms } from "../sms-contract";

smsContract("magfa, not configured", () => createMagfaSms());
for (const behavior of ["accept", "refuse", "timeout"] as const) smsContract(`synthetic ${behavior}`, () => syntheticSms(behavior));

test("sms reconciliation: a timed-out send can be resolved by its message key, without resending", async () => {
  const adapter = syntheticSms("timeout");
  const result = await adapter.send({ to: "+989000000000", subject: null, text: "sample", messageKey: "key-2" });
  assert.equal(result.outcome, "unknown");
  assert.deepEqual(await adapter.report!({ providerMessageId: null, messageKey: "key-2" }), { state: "delivered" });
});

test("contract v2: a stale alert is read and unknown fields are ignored", () => {
  const envelope = syncEnvelope("config.sync_stale");
  (envelope.payload as Record<string, unknown>).added_later = "x";
  const alert = parseSyncAlert(envelope);
  assert.equal(alert.affectedService, "competition-service");
  assert.equal(alert.recoveredAt, null);
});

test("contract v2: version 1, a foreign dedupe key and an unknown service are refused", () => {
  assert.throws(() => parseSyncAlert({ ...syncEnvelope("config.sync_stale"), schema_version: 1 }), ContractViolation);
  assert.throws(() => parseSyncAlert(syncEnvelope("config.sync_stale", { dedupe_key: "other" })), ContractViolation);
  assert.throws(() => parseSyncAlert(syncEnvelope("config.sync_stale", { affected_service: "identity-service" })), ContractViolation);
  assert.throws(() => parseSyncAlert(syncEnvelope("config.sync_recovered", { recovered_at: null })), ContractViolation);
  assert.throws(() => parseSyncAlert({ event_id: randomUUID(), event_type: "config.published" }), ContractViolation);
});

test("phones are normalized to E.164, including Persian and Arabic digits", () => {
  assert.equal(normalizePhone("۰۹۱۲ ۳۴۵ ۶۷۸۹"), "+989123456789");
  assert.equal(normalizePhone("0098-912-345-6789"), "+989123456789");
  assert.equal(normalizePhone("+٩٨٩١٢٣٤٥٦٧٨٩"), "+989123456789");
  assert.equal(normalizePhone("+44 7911 123456"), "+447911123456");
  for (const bad of ["7911123456", "+98212345678", "abc", "+0123456789"]) {
    assert.throws(() => normalizePhone(bad));
  }
});

test("email is lower-cased and masked values hide the middle", () => {
  assert.equal(normalizeEmail("  Ops@Example.COM "), "ops@example.com");
  assert.equal(maskEmail("ops@example.com"), "o***@example.com");
  assert.equal(maskPhone("+989123456789"), "+98******789");
  assert.throws(() => normalizeEmail("a b@example.com"));
});

function writeKeys(active = "v1", ids = ["v1"], index = randomBytes(32), keys?: Record<string, string>): { path: string; keys: Record<string, string> } {
  const all = keys ?? Object.fromEntries(ids.map((id) => [id, randomBytes(32).toString("base64")]));
  const path = join(mkdtempSync(join(tmpdir(), "keys-")), "contact-keys.json");
  writeFileSync(path, JSON.stringify({ active, keys: all, index: index.toString("base64") }));
  return { path, keys: all };
}

test("contact encryption: rotation keeps old values readable, context is bound, no file refuses", () => {
  const index = randomBytes(32);
  const first = writeKeys("v1", ["v1"], index);
  process.env.CONTACT_KEYS_FILE = first.path;
  const sealed = sealContact("+989123456789", "a:phone");
  const hash = contactIndex("+989123456789");
  assert.ok(!sealed.includes("9123456789"));
  process.env.CONTACT_KEYS_FILE = writeKeys("v2", [], index, { ...first.keys, v2: randomBytes(32).toString("base64") }).path;
  assert.equal(openContact(sealed, "a:phone"), "+989123456789");
  assert.ok(sealContact("x", "a:phone").startsWith("v2."));
  assert.equal(contactIndex("+989123456789"), hash);
  assert.throws(() => openContact(sealed, "b:phone"));
  delete process.env.CONTACT_KEYS_FILE;
  assert.throws(() => sealContact("x", "a:phone"), ContactKeysUnavailable);
});

test("template variables are an allow-list and values are not expanded again", () => {
  assert.equal(substitute("a {{ one }} b", { one: "{{two}}" }), "a {{two}} b");
  assert.throws(() => substitute("{{constructor}}", {}), /not allowed/);
});

test("SMTP failures: before the data it is a refusal, afterwards unknown", () => {
  assert.equal(classifySmtpError({ code: "ECONNECTION", command: "CONN" }).outcome, "refused");
  assert.equal(classifySmtpError({ responseCode: 550, command: "DATA" }).outcome, "refused");
  assert.equal(classifySmtpError({ code: "ETIMEDOUT", command: "DATA" }).outcome, "unknown");
  assert.equal(classifySmtpError(new Error("socket hang up")).outcome, "unknown");
});

test("smtp: credentials go only over TLS", () => {
  const base = { host: "smtp.example.test", from: "a@example.test", password: "synthetic" };
  const submission = smtpTransportOptions({ ...base, port: 587, user: "u" });
  assert.deepEqual([submission.secure, submission.requireTLS], [false, true]);
  const implicit = smtpTransportOptions({ ...base, port: 465, user: "u" });
  assert.deepEqual([implicit.secure, implicit.requireTLS], [true, false]);
  const open = smtpTransportOptions({ ...base, port: 25, user: undefined });
  assert.deepEqual([open.requireTLS, open.auth], [false, undefined]);
});
