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
  // A resubmission after that is a new step: it is told again, once.
  const resubmitted = () => applyIdentityEvent(envelope(status, { account_id: account, party_id: null, status: "under_review" }));
  assert.deepEqual([await resubmitted(), await resubmitted()], ["notified", "ignored"]);
  assert.equal(await unreadCount(account), 5);
  await assert.rejects(applyIdentityEvent(envelope(status, { account_id: "x", status: "approved" })));
  await assert.rejects(applyIdentityEvent(envelope("identity.passport_expiring", { account_id: account, days_left: 8 })));
});
