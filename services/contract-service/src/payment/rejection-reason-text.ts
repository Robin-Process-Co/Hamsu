import { createHash, randomUUID } from "crypto";
import { query, withTransaction } from "../infra/db";
import { enqueueEvent } from "../infra/outbox";
import { badRequest, conflict } from "../infra/errors";
import { REJECTION_REASONS, type RejectionReason } from "./payment-receipt";

/**
 * Texts of the standard rejection reasons as entered in the Admin panel (migration V8). Overrides
 * only: for a reason or a language without an entered text this module answers null and the page
 * shows the text it carries itself. No wording is part of the service.
 *
 * The newest version of a reason is in force; earlier ones are kept. The texts are shown to payers
 * as plain text; the service limits length and control characters and nothing else.
 */
export type ReasonTextVersion = { versionNo: number; fa: string | null; en: string | null; enteredBy: string; enteredAt: string };
export type ShownReasonText = { fa: string | null; en: string | null };

type Row = { version_no: string; reason_code: RejectionReason; text_fa: string | null; text_en: string | null; entered_by: string; entered_at: Date };
const COLUMNS = "version_no::text, reason_code, text_fa, text_en, entered_by, entered_at";
/** Sent once for every entered version, in the shape of `fee.account_text_changed` of competition-service. */
export const REASON_TEXT_CHANGED = "contract.rejection_reason_text_changed";
const digest = (text: string | null) => (text === null ? null : createHash("sha256").update(text, "utf8").digest("hex"));

const versionOf = (r: Row): ReasonTextVersion => ({
  versionNo: Number(r.version_no), fa: r.text_fa, en: r.text_en, enteredBy: r.entered_by, enteredAt: r.entered_at.toISOString(),
});

/** Every reason of the list with the version in force (null: none entered) and its earlier versions, newest first. */
export async function readReasonTexts(): Promise<Array<{ code: RejectionReason; inForce: ReasonTextVersion | null; versions: ReasonTextVersion[] }>> {
  // The newest 50 of each reason: many entries for one reason never hide the versions of another.
  const rows = await query<Row>(
    `SELECT ${COLUMNS} FROM (SELECT v.*, row_number() OVER (PARTITION BY reason_code ORDER BY version_no DESC) AS recent FROM receipt_rejection_reason_text_version v) ranked
      WHERE recent <= 50 ORDER BY version_no DESC`,
  );
  return REJECTION_REASONS.map((code) => {
    const versions = rows.filter((r) => r.reason_code === code).map(versionOf);
    return { code, inForce: versions[0] ?? null, versions };
  });
}

/** The texts in force by reason, for the payer. A reason without an entered text has no entry. */
export async function shownReasonTexts(): Promise<Map<RejectionReason, ShownReasonText>> {
  const rows = await query<Row>(
    `SELECT DISTINCT ON (reason_code) ${COLUMNS} FROM receipt_rejection_reason_text_version ORDER BY reason_code, version_no DESC`,
  );
  const shown = new Map<RejectionReason, ShownReasonText>();
  for (const r of rows) if (r.text_fa !== null || r.text_en !== null) shown.set(r.reason_code, { fa: r.text_fa, en: r.text_en });
  return shown;
}

function textOf(value: unknown, name: string): string | null {
  if (value === null) return null;
  const text = typeof value === "string" ? value.replace(/\r\n/g, "\n").trim() : "";
  if (text.length < 1 || text.length > 500 || /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u061c\u200b\u200d-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/.test(text)) {
    throw badRequest("REASON_TEXT_INVALID", `${name} must be 1 to 500 characters without control or invisible formatting characters (ZWNJ allowed), or null for the text of the page`, { field: name });
  }
  return text;
}

export type ReasonTextInput = { fa?: unknown; en?: unknown; expectedVersionNo?: unknown };

/**
 * Enters a new version for one reason. `null` for a language returns it to the text of the page.
 * `expectedVersionNo` is the version of that reason the operator saw (null when none existed):
 * when another one is in force nothing is written.
 *
 * The caller must have established that the actor is the Super Admin.
 */
export async function enterReasonText(actorId: string, code: unknown, input: ReasonTextInput, clock: () => Date = () => new Date()): Promise<ReasonTextVersion> {
  if (!actorId || actorId.length > 200) throw new Error("An actor is required to enter a rejection reason text");
  if (typeof code !== "string" || !(REJECTION_REASONS as readonly string[]).includes(code)) {
    throw badRequest("VALIDATION_FAILED", "code is not a standard rejection reason", { field: "code", allowed: [...REJECTION_REASONS] });
  }
  const fa = textOf(input.fa, "fa");
  const en = textOf(input.en, "en");
  const expected = input.expectedVersionNo;
  if (expected !== null && (typeof expected !== "number" || !Number.isInteger(expected) || expected < 1)) {
    throw badRequest("VALIDATION_FAILED", "expectedVersionNo must be the version number last read for this reason, or null when none existed", { field: "expectedVersionNo" });
  }
  return withTransaction(async (db) => {
    // One writer per reason at a time: the check of the version in force and the new row do not overlap.
    await query("SELECT pg_advisory_xact_lock(hashtext('receipt_rejection_reason_text:' || $1))", [code], db);
    const inForce = (await query<{ version_no: string }>(
      "SELECT version_no::text FROM receipt_rejection_reason_text_version WHERE reason_code = $1 ORDER BY version_no DESC LIMIT 1", [code], db,
    ))[0];
    const current = inForce ? Number(inForce.version_no) : null;
    if (current !== expected) {
      throw conflict("REASON_TEXT_CHANGED", "Another version is in force than the one this entry was based on. Nothing was changed.", { versionInForce: current });
    }
    const row = (await query<Row>(
      `INSERT INTO receipt_rejection_reason_text_version (reason_code, text_fa, text_en, entered_by, entered_at) VALUES ($1, $2, $3, $4, $5) RETURNING ${COLUMNS}`,
      [code, fa, en, actorId, clock()], db,
    ))[0];
    // An event per version: which reason, which version, who and when, and the digest of each text. The texts stay
    // in this table. It waits in the outbox of this service, which is sent only while the payment publisher is on, and
    // no service reads it yet: it is not the audit record of D-199 item 3.
    await enqueueEvent(db, {
      eventType: REASON_TEXT_CHANGED,
      aggregateId: randomUUID(),
      actorId,
      payload: {
        reason_code: row.reason_code, version_no: Number(row.version_no), previous_version_no: current,
        text_sha256_fa: digest(row.text_fa), text_sha256_en: digest(row.text_en), entered_at: row.entered_at.toISOString(),
      },
    });
    return versionOf(row);
  });
}
