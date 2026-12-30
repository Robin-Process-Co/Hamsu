import { strict as assert } from "assert";
import { randomUUID } from "crypto";
import { readFileSync } from "fs";
import { join } from "path";
import { test } from "../harness";
import { resetTemplates, syncEnvelope } from "../fixtures";
import { getPool, query } from "../../src/infra/db";
import { parseSyncAlert } from "../../src/alerts/contract";
import { applySyncAlert } from "../../src/alerts/incidents";
import { listTemplates, previewTemplate, publicationMode, publishDraft, setPublicationMode, restoreVersion, saveDraft, smsLength, templateHistory } from "../../src/admin/templates";
import { renderTemplate } from "../../src/delivery/templates";
import { listDeliveries, listIncidents } from "../../src/admin/monitoring";

const author = randomUUID();
const publisher = randomUUID();
const ref = { templateKey: "config.sync_stale", channel: "sms" as const };

async function reset(): Promise<void> {
  await query(`TRUNCATE in_app_inbox_item, delivery_attempt, notification_record, incident, event_inbox, alert_route,
    recipient_group_member, recipient_group, operational_contact, communication_audit CASCADE`);
  await resetTemplates();
}

test("templates: unknown variables refused, the author cannot publish, records keep their version", async () => {
  await reset();
  await assert.rejects(saveDraft(author, { ...ref, body: "{{phone}}", expectedVersion: 0 }), /variable/);
  await applySyncAlert(parseSyncAlert(syncEnvelope("config.sync_stale")));
  const version = await saveDraft(author, { ...ref, body: "تازه {{version_no}}", expectedVersion: 0 });
  await assert.rejects(publishDraft(author, ref, version), /writer/);
  await publishDraft(publisher, ref, version);
  await assert.rejects(publishDraft(publisher, ref, version), /no longer exists/);
  await applySyncAlert(parseSyncAlert(syncEnvelope("config.sync_stale", {}, "2027-01-11T08:00:00.000Z")));
  const sms = await listDeliveries({ status: "failed" }) as { channel: string; templateVersion: number }[];
  assert.deepEqual(sms.filter((r) => r.channel === "sms").map((r) => r.templateVersion), [2, 1]);
});

test("incident list counts what did not reach anyone", async () => {
  await reset();
  await applySyncAlert(parseSyncAlert(syncEnvelope("config.sync_stale")));
  const [incident] = await listIncidents({ openOnly: true }) as { undelivered: number; pending: number }[];
  assert.equal(incident.undelivered, 2);
  assert.equal(incident.pending, 0);
  await assert.rejects(listIncidents({ limit: 1000 }), /limit/);
});

test("templates: English is kept apart, history is complete, a restore does not launder authorship", async () => {
  await reset();
  const en = { ...ref, locale: "en-US" as const };
  const first = await saveDraft(author, { ...en, body: "first {{version_no}}", expectedVersion: 0 });
  await saveDraft(author, { ...en, body: "second", expectedVersion: first });
  // Another operator restores the author's unpublished text: the author still cannot publish it.
  const restored = await restoreVersion(publisher, { ...en, version: first, expectedVersion: first + 1 });
  await assert.rejects(publishDraft(author, en, restored), /writer/);
  await assert.rejects(publishDraft(publisher, en, restored), /writer/);
  await publishDraft(randomUUID(), en, restored);
  const history = await templateHistory(en) as { version: number; status: string; body: string }[];
  assert.deepEqual(history.map((h) => [h.version, h.status]), [[restored, "active"], [first + 1, "retired"], [first, "retired"]]);
  assert.equal(history[0].body, "first {{version_no}}");
  // The Persian text of the same key and channel is untouched.
  assert.deepEqual((await templateHistory(ref) as { status: string }[]).map((h) => h.status), ["active"]);
  await assert.rejects(restoreVersion(publisher, { ...en, version: 99, expectedVersion: 0 }), /Unknown version/);
  await assert.rejects(saveDraft(author, { ...ref, locale: "de-DE" as "en-US", body: "x", expectedVersion: 0 }), /language/);
});

test("templates: a preview uses synthetic values and counts SMS parts as operators do", async () => {
  assert.equal(previewTemplate("config.sync_stale", null, "v{{version_no}}", "en-US").body, "v7");
  assert.throws(() => previewTemplate("config.sync_stale", null, "x", "de-DE" as "en-US"), /language/);
  assert.deepEqual(smsLength("a".repeat(160)), { characters: 160, encoding: "GSM-7", segments: 1 });
  assert.deepEqual(smsLength("a".repeat(161)), { characters: 161, encoding: "GSM-7", segments: 2 });
  assert.deepEqual(smsLength("[€"), { characters: 4, encoding: "GSM-7", segments: 1 });
  assert.deepEqual(smsLength("س".repeat(70)), { characters: 70, encoding: "UCS-2", segments: 1 });
  assert.deepEqual(smsLength("س".repeat(135)), { characters: 135, encoding: "UCS-2", segments: 3 });
});

test("templates: a prepared draft needs one operator to save it and another to publish it", async () => {
  await reset();
  const [writer, approver] = [randomUUID(), randomUUID()];
  const draft = async (operator: string) => (await listTemplates(operator))
    .find((t) => t.templateKey === ref.templateKey && t.channel === ref.channel && t.status === "draft")!;
  // As a migration prepares a text: a draft without writers. The fixtures hold active texts only.
  await query(`INSERT INTO notification_template (template_key, channel, locale, version, status, body)
    VALUES ($1, $2, 'fa-IR', 2, 'draft', 'prepared {{version_no}}')`, [ref.templateKey, ref.channel]);
  const prepared = await draft(writer);
  assert.equal(prepared.needsWriter, true);
  for (const operator of [writer, approver]) {
    await assert.rejects(publishDraft(operator, ref, prepared.version), (e: { code?: string }) => e.code === "WRITER_REQUIRED");
  }
  // Saving the text unchanged is enough to become its writer.
  const version = await saveDraft(writer, { ...ref, body: prepared.body, expectedVersion: prepared.version });
  assert.equal((await draft(writer)).needsWriter, false);
  await assert.rejects(publishDraft(writer, ref, version), (e: { code?: string }) => e.code === "SELF_PUBLICATION");
  await publishDraft(approver, ref, version);
  await resetTemplates();
});

test("templates: the Super Admin publishes alone until two-person publication is chosen; others never do", async () => {
  await reset();
  const [superAdmin, other] = [randomUUID(), randomUUID()];
  await query("UPDATE template_publication_setting SET two_person = FALSE");
  const save = (operator: string, expectedVersion: number) => saveDraft(operator, { ...ref, body: "تازه {{version_no}}", expectedVersion });

  const own = await save(superAdmin, 0);
  await assert.rejects(publishDraft(superAdmin, ref, own), /writer/);
  await publishDraft(superAdmin, ref, own, true);
  const theirs = await save(other, 0);
  await assert.rejects(publishDraft(other, ref, theirs), /writer/);

  const mode = await publicationMode();
  await assert.rejects(setPublicationMode(other, false, true, mode.version), /Only the Super Admin/);
  await assert.rejects(setPublicationMode(superAdmin, true, "yes", mode.version), /true or false/);
  await setPublicationMode(superAdmin, true, true, mode.version);
  await assert.rejects(setPublicationMode(superAdmin, true, false, mode.version), /read it again/);
  await publishDraft(superAdmin, ref, theirs, true);
  const again = await save(superAdmin, 0);
  await assert.rejects(publishDraft(superAdmin, ref, again, true), /writer/);
  await publishDraft(other, ref, again);
  await setPublicationMode(superAdmin, true, false, (await publicationMode()).version);
  assert.equal((await query("SELECT 1 FROM communication_audit WHERE action = 'template.publication_mode'")).length, 2);
  await resetTemplates();
});

test("templates: the access-code text takes one code, no link and two parts, and the send uses it", async () => {
  const [writer, approver] = [randomUUID(), randomUUID()];
  const ref = { templateKey: "registration.access_code", channel: "sms" as const };
  const refused = (body: string, code: string) =>
    assert.rejects(saveDraft(writer, { ...ref, body, expectedVersion: 0 }), (e: { code?: string }) => e.code === code, body);
  await refused("بدون کد", "TEMPLATE_CODE_REQUIRED");
  await refused("{code}", "TEMPLATE_CODE_REQUIRED");
  await refused("{{code}} {{code}}", "TEMPLATE_CODE_REQUIRED");
  await refused("{{code}} https://x", "TEMPLATE_LINK_NOT_ALLOWED");
  await refused("{{code}} hamsu.ir", "TEMPLATE_LINK_NOT_ALLOWED");
  await refused(`{{code}} ${"ا".repeat(130)}`, "TEMPLATE_TOO_LONG");
  await refused("{{code}} {{name}}", "TEMPLATE_VARIABLE_NOT_ALLOWED");
  await assert.rejects(saveDraft(writer, { ...ref, channel: "email", subject: "s", body: "{{code}}", expectedVersion: 0 }));

  const version = await saveDraft(writer, { ...ref, body: "کد: {{code}}", expectedVersion: 0 });
  const mine = async (operator: string) => (await listTemplates(operator))
    .find((t) => t.templateKey === ref.templateKey && t.status === "draft")?.ownDraft;
  assert.deepEqual([await mine(writer), await mine(approver)], [true, false]);
  await assert.rejects(publishDraft(writer, ref, version), (e: { code?: string }) => e.code === "SELF_PUBLICATION");
  await publishDraft(approver, ref, version);
  assert.equal((await renderTemplate(getPool(), ref.templateKey, "sms", { code: "1234" }))?.body, "کد: 1234");
  // Other tests expect the approved text or their own fixtures.
  await resetTemplates();
});

test("templates: the confirmation texts are drafts that preview, fit two SMS parts and carry no link", async () => {
  const sql = readFileSync(join(__dirname, "../../flyway/sql/V25__confirmation_texts.sql"), "utf8");
  const rows = [...sql.matchAll(/\('(confirmation\.[a-z_]+)', '([^']+)',\s*'([^']+)'\)/g)];
  assert.equal(rows.length, 7);
  assert.match(sql, /'draft'/);
  for (const [, key, subject, body] of rows) {
    previewTemplate(key, subject, body);
    assert.ok(smsLength(previewTemplate(key, null, `همسو: ${body}`).body).segments <= 2, key);
  }
  const ref = { templateKey: "confirmation.lapsed", channel: "sms" as const };
  const refused = (body: string, code: string) =>
    assert.rejects(saveDraft(randomUUID(), { ...ref, body, expectedVersion: 0 }), (e: { code?: string }) => e.code === code, body);
  await refused("hamsu.ir", "TEMPLATE_LINK_NOT_ALLOWED");
  await refused("ا".repeat(135), "TEMPLATE_TOO_LONG");
  await refused("{{deadline}}", "TEMPLATE_VARIABLE_NOT_ALLOWED");
});
