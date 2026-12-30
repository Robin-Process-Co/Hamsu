import { strict as assert } from "assert";
import { randomUUID } from "crypto";
import { readFileSync } from "fs";
import { join } from "path";
import { test } from "../harness";
import { previewTemplate } from "../../src/admin/templates";
import { listInbox, unreadCount } from "../../src/center/inbox";
import { identityNoticesEnabled } from "../../src/identity/consumer";
import { applyIdentityEvent } from "../../src/identity/notices";
import { query } from "../../src/infra/db";

const envelope = (eventType: string, payload: Record<string, unknown>, eventId: string = randomUUID()) =>
  ({ event_id: eventId, event_type: eventType, schema_version: 1, payload });
const status = "identity.verification_status_changed";

test("identity notices: each proposed text is a draft the preview accepts; off by default", async () => {
  const sql = readFileSync(join(__dirname, "../../flyway/sql/V29__identity_notice_texts.sql"), "utf8");
  const rows = [...sql.matchAll(/\('(identity\.[a-z_]+)', '([^']+)',\s*'([^']+)'\)/g)];
  assert.equal(rows.length, 7);
  for (const [, key, subject, body] of rows) previewTemplate(key, subject, body);
  delete process.env.NOTIFICATION_IDENTITY_NOTICES_ENABLED;
  assert.equal(identityNoticesEnabled(), false);
});

test("identity notices: the owner's eleven texts are drafts the preview accepts, with no link in them", () => {
  const sql = readFileSync(join(__dirname, "../../flyway/sql/V30__identity_notice_owner_texts.sql"), "utf8");
  const rows = [...sql.matchAll(/\('(identity\.[a-z_]+)', '([^']+)',\s*'([^']+)'\)/g)];
  assert.equal(rows.length, 11);
  for (const [, key, subject, body] of rows) {
    const shown = previewTemplate(key, subject, body);
    assert.doesNotMatch(`${shown.subject} ${shown.body}`, /\{|\}|https?:|www\./);
  }
  assert.match(previewTemplate("identity.passport_expiring", rows[6][2], rows[6][3]).body, /تنها ۷ روز/);
});

test("identity notices: each further event tells the named account once", async () => {
  const keys = ["passport_expired", "representative_change_received", "recheck_received", "service_disrupted"].map((k) => `identity.${k}`);
  await query("TRUNCATE in_app_inbox_item, delivery_attempt, notification_record, event_inbox, notification_template");
  await query(
    `INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body, published_at)
     SELECT k, 'in_app', 'fa-IR', 1, 'active', k, 'text', now() FROM unnest($1::text[]) AS k`, [keys],
  );
  const account = randomUUID();
  for (const key of keys) {
    const event = envelope(key, { account_id: account });
    assert.deepEqual([await applyIdentityEvent(event), await applyIdentityEvent(event)], ["notified", "duplicate"]);
    await assert.rejects(applyIdentityEvent(envelope(key, { account_id: "x" })));
  }
  assert.equal(await applyIdentityEvent(envelope("identity.service_disrupted", { account_id: account })), "ignored");
  assert.equal(await unreadCount(account), 4);

  // The same change sent again as a new event is the same notice.
  const change = { account_id: account, change_id: randomUUID() };
  assert.equal(await applyIdentityEvent(envelope("identity.recheck_received", change)), "notified");
  assert.equal(await applyIdentityEvent(envelope("identity.recheck_received", change)), "ignored");
  assert.equal(await unreadCount(account), 5);
});

test("identity notices: the named account is told once; progress of several cases does not repeat", async () => {
  await query("TRUNCATE in_app_inbox_item, delivery_attempt, notification_record, event_inbox, notification_template");
  await query(
    `INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body, published_at)
     SELECT k, 'in_app', 'fa-IR', 1, 'active', k, CASE WHEN k = 'identity.passport_expiring' THEN '{{days}}' ELSE 'text' END, now()
       FROM unnest($1::text[]) AS k`,
    [["verification_under_review", "verification_approved", "verification_correction", "representative_added",
      "representative_removed", "passport_expiring"].map((k) => `identity.${k}`)],
  );
  const account = randomUUID();
  const previous = randomUUID();
  const submitted = envelope(status, { account_id: account, party_id: null, status: "under_review" });
  assert.equal(await applyIdentityEvent(submitted), "notified");
  assert.equal(await applyIdentityEvent(submitted), "duplicate");
  assert.equal(await applyIdentityEvent(envelope(status, { account_id: account, party_id: null, status: "under_review" })), "ignored");
  assert.equal(await applyIdentityEvent(envelope(status, { account_id: account, party_id: randomUUID(), status: "approved", complete: false })), "ignored");
  assert.equal(await unreadCount(account), 1);
  await applyIdentityEvent(envelope(status, { account_id: account, party_id: randomUUID(), status: "approved", complete: true }));
  await applyIdentityEvent(envelope(status, { account_id: account, party_id: null, status: "correction_required" }));
  await applyIdentityEvent(envelope("identity.representative_replaced", { new_account_id: account, previous_account_id: previous }));
  await applyIdentityEvent(envelope("identity.passport_expiring", { account_id: previous, days_left: 7 }));
  assert.deepEqual([await unreadCount(account), await unreadCount(previous)], [4, 2]);
  assert.equal((await listInbox(previous)).items[0].body, "۷");

  // Not approved: recorded, never shown.
  await applyIdentityEvent(envelope(status, { account_id: account, party_id: null, status: "rejected" }));
  assert.equal(await unreadCount(account), 4);
  assert.equal((await query("SELECT 1 FROM notification_record WHERE failure_code = 'TEMPLATE_NOT_APPROVED'")).length, 1);
  await assert.rejects(applyIdentityEvent(envelope(status, { account_id: "x", status: "approved" })));
  await assert.rejects(applyIdentityEvent(envelope("identity.passport_expiring", { account_id: account, days_left: 31 })));
  await assert.rejects(applyIdentityEvent(envelope("identity.representative_replaced", { new_account_id: null, previous_account_id: null })));
  // A late check still says the true number of days; an end without a successor tells the one who left.
  const leaver = randomUUID();
  await applyIdentityEvent(envelope("identity.passport_expiring", { account_id: leaver, days_left: 5, step: 7 }));
  assert.equal((await listInbox(leaver)).items[0].body, "۵");
  await applyIdentityEvent(envelope("identity.representative_replaced", { new_account_id: null, previous_account_id: leaver }));
  assert.equal(await unreadCount(leaver), 2);
});
