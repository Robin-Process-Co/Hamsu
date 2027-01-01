import { strict as assert } from "assert";
import { readFileSync } from "fs";
import { join } from "path";
import { test } from "../harness";
import { previewTemplate, readableText, smsLength } from "../../src/admin/templates";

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

test("journey notices: every fee reminder and overdue draft renders in its language", () => {
  const sql = readFileSync(join(__dirname, "../../flyway/sql/V41__fee_reminder_texts.sql"), "utf8");
  const rows = [...sql.matchAll(/\('(fee\.[a-z]+)', '([a-z_]+)', '(fa-IR|en-US)', 1, 'draft', '([^']+)', '([^']+)'\)/g)];
  assert.equal(rows.length, 8);
  for (const [, key, , locale, subject, body] of rows) {
    assert.doesNotMatch(previewTemplate(key, subject, body, locale as "fa-IR" | "en-US").body, /\{\{/);
  }
});

test("journey notices: a text that can hide or reorder what is read is refused", () => {
  for (const bad of ["a\u202eb", "a\u200bb", "a\u2066b", "a\u0000b"]) {
    assert.throws(() => readableText(bad, "body"), /control or invisible/);
  }
  assert.throws(() => readableText("one\ntwo", "subject"), /control or invisible/);
  assert.equal(readableText("می\u200cشود\r\nدوم", "body"), "می\u200cشود\nدوم");
});

