import assert from "node:assert/strict";
import { enterFeeAccountText, readFeeAccountTextVersions, shownFeeAccountText } from "../../src/competition/fee-account-text";
import { query } from "../../src/infra/db";
import type { DomainError } from "../../src/infra/errors";
import { test } from "../harness";
import { at, count, resetDb, START } from "./helpers";

const code = (work: Promise<unknown>) => work.then(() => "ok", (e: DomainError) => e.code ?? String((e as Error).message));
const ADMIN = "super-admin-1";
// Invented test text only: no account content belongs in code or tests.
const TEST_TEXT = "TEST ONLY: this is no real account.\nInvented text for the test environment.";

test("fee account text: nothing is shown until a version with a text is in force; each entry is a new version, the newest is in force, and a version never changes", async () => {
  await resetDb();
  const environment = process.env.HAMSU_APP_ENV;
  try {
    process.env.HAMSU_APP_ENV = "stage";
    assert.deepEqual([await shownFeeAccountText(true), (await readFeeAccountTextVersions()).inForce], [null, null]);

    // What is not a text, a flag or a version number.
    for (const text of [undefined, "", "   ", 7, "x".repeat(2001), "a\u0000b", "a\tb", "12\u202e34", "12\u206634", "a\u0085b", "a\u2028b", "12\u200b34", "12\u200d34", "12\u200e34", "a\ufeffb", "12\u00ad34", "12\u061c34"]) {
      assert.equal(await code(enterFeeAccountText(ADMIN, { text, testContent: true, expectedVersionNo: null }, at(START))), "FEE_ACCOUNT_TEXT_INVALID", JSON.stringify(text));
    }
    for (const testContent of [undefined, "true", 1, null]) {
      assert.equal(await code(enterFeeAccountText(ADMIN, { text: TEST_TEXT, testContent, expectedVersionNo: null }, at(START))), "VALIDATION_FAILED", String(testContent));
    }
    for (const expectedVersionNo of [undefined, "1", 0, 1.5, -1]) {
      assert.equal(await code(enterFeeAccountText(ADMIN, { text: TEST_TEXT, testContent: true, expectedVersionNo }, at(START))), "VALIDATION_FAILED", String(expectedVersionNo));
    }
    assert.equal(await count("fee_account_text_version"), 0);

    const first = await enterFeeAccountText(ADMIN, { text: `  ${TEST_TEXT.replace("\n", "\r\n")}  `, testContent: true, expectedVersionNo: null }, at(START));
    assert.deepEqual([first.versionNo, first.text, first.testContent, first.enteredBy, first.enteredAt], [1, TEST_TEXT, true, ADMIN, new Date(START).toISOString()]);
    assert.deepEqual(await shownFeeAccountText(true), { text: TEST_TEXT, test: true });
    // One event per version for the audit trail, without the text.
    const events = await query<{ actor_id: string; payload: Record<string, unknown> }>("SELECT headers->>'actor_id' AS actor_id, payload FROM outbox_message WHERE event_type = 'fee.account_text_changed'");
    assert.deepEqual(events.map((e) => [e.actor_id, e.payload.version_no, e.payload.previous_version_no, e.payload.has_text, e.payload.test_content]), [[ADMIN, 1, null, true, true]]);
    assert.equal(JSON.stringify(events).includes("Invented"), false);
    assert.equal(events[0].payload.text_sha256, require("crypto").createHash("sha256").update(TEST_TEXT, "utf8").digest("hex"));
    // A test text is shown on a test invoice only.
    assert.equal(await shownFeeAccountText(false), null);
    // ZWNJ is kept: Persian needs it.
    assert.equal(await code(enterFeeAccountText(ADMIN, { text: "TEST ONLY: می\u200cشود", testContent: true, expectedVersionNo: 7 }, at(START))), "FEE_ACCOUNT_TEXT_CHANGED");

    // Based on a version that is no longer in force, or on none when one exists: nothing is written.
    for (const expectedVersionNo of [null, 2]) {
      assert.equal(await code(enterFeeAccountText(ADMIN, { text: "TEST ONLY: another invented text", testContent: true, expectedVersionNo }, at(START))), "FEE_ACCOUNT_TEXT_CHANGED");
    }
    // Ten entries based on the same version: one is written.
    const raced = await Promise.all(Array.from({ length: 10 }, (_, i) =>
      code(enterFeeAccountText(ADMIN, { text: `TEST ONLY: invented text ${i}`, testContent: true, expectedVersionNo: 1 }, at(START + 1000)))));
    assert.deepEqual([raced.filter((r) => r === "ok").length, raced.filter((r) => r === "FEE_ACCOUNT_TEXT_CHANGED").length, await count("fee_account_text_version")], [1, 9, 2]);
    assert.match((await shownFeeAccountText(true))!.text, /^TEST ONLY: invented text \d$/);

    // Taking the text away is a version too; the earlier ones stay.
    const gone = await enterFeeAccountText(ADMIN, { text: null, testContent: true, expectedVersionNo: 2 }, at(START + 2000));
    assert.deepEqual([gone.versionNo, gone.text, await shownFeeAccountText(true)], [3, null, null]);
    const read = await readFeeAccountTextVersions();
    assert.deepEqual([read.inForce?.versionNo, read.versions.map((v) => v.versionNo), read.versions[2].text], [3, [3, 2, 1], TEST_TEXT]);
    await assert.rejects(query("UPDATE fee_account_text_version SET body = 'x' WHERE version_no = 1"), /cannot be changed or removed/);
    await assert.rejects(query("DELETE FROM fee_account_text_version WHERE version_no = 1"), /cannot be changed or removed/);
    await assert.rejects(query("TRUNCATE fee_account_text_version"));
  } finally {
    if (environment === undefined) delete process.env.HAMSU_APP_ENV; else process.env.HAMSU_APP_ENV = environment;
  }
});

test("fee account text D-362: where only test accounts may act only test content is entered and shown; production takes and shows no test content", async () => {
  await resetDb();
  const environment = process.env.HAMSU_APP_ENV;
  const enter = (testContent: boolean, expectedVersionNo: number | null) =>
    code(enterFeeAccountText(ADMIN, { text: "TEST ONLY: invented text", testContent, expectedVersionNo }, at(START)));
  try {
    // Stage, an environment without a name and one with an unknown name: content that is not a test is refused.
    for (const name of ["stage", undefined, "other"]) {
      if (name === undefined) delete process.env.HAMSU_APP_ENV; else process.env.HAMSU_APP_ENV = name;
      assert.equal(await enter(false, null), "FEE_ACCOUNT_TEST_CONTENT_REQUIRED", String(name));
    }
    assert.equal(await count("fee_account_text_version"), 0);
    process.env.HAMSU_APP_ENV = "stage";
    assert.equal(await enter(true, null), "ok");
    assert.deepEqual(await shownFeeAccountText(true), { text: "TEST ONLY: invented text", test: true });

    // The same data under the name production: the test text is not shown, and no test content is taken.
    process.env.HAMSU_APP_ENV = "production";
    assert.deepEqual([await shownFeeAccountText(true), await shownFeeAccountText(false)], [null, null]);
    assert.equal(await enter(true, 1), "FEE_ACCOUNT_TEST_CONTENT_REFUSED");
    assert.equal(await enter(false, 1), "ok");
    // Content that is not a test is shown on an invoice that is not a test, and never on a test invoice.
    assert.deepEqual(await shownFeeAccountText(false), { text: "TEST ONLY: invented text", test: false });
    assert.equal(await shownFeeAccountText(true), null);
    // And back: content that is not marked as a test is never shown where only test accounts may act.
    for (const name of ["stage", undefined, "other"]) {
      if (name === undefined) delete process.env.HAMSU_APP_ENV; else process.env.HAMSU_APP_ENV = name;
      assert.deepEqual([await shownFeeAccountText(true), await shownFeeAccountText(false)], [null, null], String(name));
    }
  } finally {
    if (environment === undefined) delete process.env.HAMSU_APP_ENV; else process.env.HAMSU_APP_ENV = environment;
  }
});
