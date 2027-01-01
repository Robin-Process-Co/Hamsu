import { strict as assert } from "assert";
import { readFileSync } from "fs";
import { join } from "path";
import { test } from "../harness";
import { query, withTransaction } from "../../src/infra/db";

const FILES = ["V38__invoice_notice_texts", "V39__established_email_and_payment_texts", "V40__english_journey_texts", "V41__fee_reminder_texts"];
const SAVED = [
  ["invoice.issued", "in_app", "fa-IR"], ["confirmation.established", "email", "fa-IR"],
  ["confirmation.result_winner", "sms", "en-US"], ["fee.reminder", "email", "en-US"],
];

test("journey migrations: a text saved before them stays as it is", async () => {
  const undo = new Error("undo");
  await assert.rejects(withTransaction(async (db) => {
    await query("TRUNCATE notification_template", [], db);
    for (const [key, channel, locale] of SAVED) {
      await query(
        `INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body)
         VALUES ($1, $2, $3, 1, 'draft', $4, 'saved before')`, [key, channel, locale, channel === "sms" ? null : "saved title"], db,
      );
    }
    for (const file of FILES) await query(readFileSync(join(__dirname, `../../flyway/sql/${file}.sql`), "utf8"), [], db);
    const kept = await query<{ n: number }>("SELECT COUNT(*)::int AS n FROM notification_template WHERE body = 'saved before'", [], db);
    assert.equal(kept[0].n, SAVED.length);
    const added = await query<{ n: number }>("SELECT COUNT(*)::int AS n FROM notification_template WHERE body <> 'saved before'", [], db);
    assert.ok(added[0].n > 0, "the other texts are still added");
    throw undo;
  }), undo);
});
