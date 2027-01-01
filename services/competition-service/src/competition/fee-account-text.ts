import { createHash, randomUUID } from "crypto";
import { query, withTransaction, type Db } from "../infra/db";
import { enqueueEvent } from "../infra/outbox";
import { badRequest, conflict } from "../infra/errors";
import { productionEnvironment, syntheticOnly } from "../infra/synthetic-only";
import { dbClock, type ClockFn } from "./store";

/**
 * The text that tells a payer where the platform fee is paid (technical decision of MasterAgent,
 * 2027-01-01; migration V24). The content is the Owner's: none is part of the code, and while no
 * version with a body is in force nothing is shown.
 *
 * One text is in force at a time, the newest version; earlier versions are kept. Where only test
 * accounts may act (D-362) a text is accepted only when the command states that it is invented
 * test content, and it is always read as a test there; in the environment named `production` test
 * content is refused. So a real account cannot be entered on Stage by mistake, and a test text
 * cannot be entered in production.
 */
export type FeeAccountTextVersion = { versionNo: number; text: string | null; testContent: boolean; enteredBy: string; enteredAt: string };

type Row = { version_no: string; body: string | null; test_content: boolean; entered_by: string; entered_at: Date };
const versionOf = (r: Row): FeeAccountTextVersion => ({
  versionNo: Number(r.version_no), text: r.body, testContent: r.test_content, enteredBy: r.entered_by, enteredAt: r.entered_at.toISOString(),
});

/** The version in force and the earlier ones, newest first: for the Super Admin. */
export async function readFeeAccountTextVersions(limit = 50): Promise<{ inForce: FeeAccountTextVersion | null; versions: FeeAccountTextVersion[] }> {
  const rows = await query<Row>(
    "SELECT version_no::text, body, test_content, entered_by, entered_at FROM fee_account_text_version ORDER BY version_no DESC LIMIT $1",
    [Math.min(Math.max(Math.trunc(limit), 1), 200)],
  );
  const versions = rows.map(versionOf);
  return { inForce: versions[0] ?? null, versions };
}

/**
 * What a payer is shown: the text in force and whether it is a test. Null when no text is in
 * force. Where only test accounts may act a text that is not stored as test content is not shown
 * at all (it could only have come from another environment's data), and a shown one is a test.
 * And a text is shown only on an invoice of its own kind: a test text on a test invoice, any other
 * text on an invoice that is not a test. So data of a test environment restored elsewhere never
 * puts a real account on a test invoice, nor a test text on a real one.
 */
export async function shownFeeAccountText(invoiceIsTest: boolean, db?: Db): Promise<{ text: string; test: boolean } | null> {
  const row = (await query<Row>(
    "SELECT version_no::text, body, test_content, entered_by, entered_at FROM fee_account_text_version ORDER BY version_no DESC LIMIT 1", [], db,
  ))[0];
  if (!row || row.body === null) return null;
  if (syntheticOnly() && !row.test_content) return null;
  if (productionEnvironment() && row.test_content) return null;
  if (row.test_content !== invoiceIsTest) return null;
  return { text: row.body, test: row.test_content };
}

export type FeeAccountTextInput = { text?: unknown; testContent?: unknown; expectedVersionNo?: unknown };

/**
 * Enters a new version. `text: null` takes the text away. `expectedVersionNo` is the version the
 * operator saw (null when none existed): when another one is in force nothing is written.
 *
 * The caller must have established that the actor is the Super Admin: the only HTTP path is
 * `InternalFeeAccountTextController`.
 */
export async function enterFeeAccountText(actorId: string, input: FeeAccountTextInput, clockFn: ClockFn = dbClock): Promise<FeeAccountTextVersion> {
  if (!actorId || actorId.length > 200) throw new Error("An actor is required to enter the fee account text");
  let body: string | null = null;
  if (input.text !== null) {
    const text = typeof input.text === "string" ? input.text.replace(/\r\n/g, "\n").trim() : "";
    // Line breaks are part of such a text. Refused: other control characters, and the invisible characters that can
    // reorder or hide what is read (bidirectional overrides and isolates, marks, zero-width characters, the soft hyphen, line and
    // paragraph separators), because they can disguise an account number. ZWNJ stays: Persian needs it.
    if (text.length < 1 || text.length > 2000 || /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u061c\u200b\u200d-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/.test(text)) {
      throw badRequest("FEE_ACCOUNT_TEXT_INVALID", "text must be 1 to 2000 characters without control or invisible formatting characters, or null to take the text away");
    }
    body = text;
  }
  if (typeof input.testContent !== "boolean") throw badRequest("VALIDATION_FAILED", "testContent must be true or false");
  const expected = input.expectedVersionNo;
  if (expected !== null && (typeof expected !== "number" || !Number.isInteger(expected) || expected < 1)) {
    throw badRequest("VALIDATION_FAILED", "expectedVersionNo must be the version number last read, or null when none existed");
  }
  if (syntheticOnly() && !input.testContent) {
    throw conflict("FEE_ACCOUNT_TEST_CONTENT_REQUIRED", "Only invented test content can be entered here. Nothing was changed.");
  }
  if (productionEnvironment() && input.testContent) {
    throw conflict("FEE_ACCOUNT_TEST_CONTENT_REFUSED", "Test content cannot be entered here. Nothing was changed.");
  }
  return withTransaction(async (db) => {
    // One writer at a time: the check of the version in force and the new row do not overlap.
    await query("SELECT pg_advisory_xact_lock(hashtext('fee_account_text_version'))", [], db);
    const inForce = (await query<{ version_no: string }>("SELECT version_no::text FROM fee_account_text_version ORDER BY version_no DESC LIMIT 1", [], db))[0];
    const current = inForce ? Number(inForce.version_no) : null;
    if (current !== expected) {
      throw conflict("FEE_ACCOUNT_TEXT_CHANGED", "Another version is in force than the one this entry was based on. Nothing was changed.", { versionInForce: current });
    }
    const clock = await clockFn(db);
    const row = (await query<Row>(
      `INSERT INTO fee_account_text_version (body, test_content, entered_by, entered_at) VALUES ($1, $2, $3, $4)
       RETURNING version_no::text, body, test_content, entered_by, entered_at`,
      [body, input.testContent, actorId, clock.iso], db,
    ))[0];
    // An event per version: who entered which version, and of which kind. The text itself stays in this service's
    // table; the event carries its SHA-256 digest, so it can be matched to a version. This is not yet the audit record
    // of D-199 item 3: no service reads these events today, so that requirement stays open.
    await enqueueEvent(db, {
      eventType: "fee.account_text_changed",
      aggregateId: randomUUID(),
      actorId,
      payload: { version_no: Number(row.version_no), previous_version_no: current, has_text: body !== null, text_sha256: body === null ? null : createHash("sha256").update(body, "utf8").digest("hex"), test_content: row.test_content, entered_at: clock.iso },
    });
    return versionOf(row);
  });
}
