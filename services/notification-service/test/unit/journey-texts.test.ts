import { strict as assert } from "assert";
import { readFileSync } from "fs";
import { join } from "path";
import { test } from "../harness";
import { previewTemplate, smsLength } from "../../src/admin/templates";

test("journey notices: every English draft renders, and an SMS takes no more than two parts", () => {
  const sql = readFileSync(join(__dirname, "../../flyway/sql/V40__english_journey_texts.sql"), "utf8");
  const rows = [...sql.matchAll(/\('([a-z_.]+)', '([a-z_]+)', 'en-US', 1, 'draft', (NULL|'[^']*'), '([^']+)'\)/g)];
  assert.equal(rows.length, 20);
  for (const [, key, channel, subject, body] of rows) {
    const shown = previewTemplate(key, subject === "NULL" ? null : subject.slice(1, -1), body, "en-US");
    assert.doesNotMatch(shown.body, /\{\{/);
    if (channel === "sms") assert.ok(smsLength(shown.body).segments <= 2, key);
  }
});
