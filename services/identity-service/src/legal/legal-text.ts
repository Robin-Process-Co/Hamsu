import { ConflictException } from "@nestjs/common";
import { query } from "../db";

export const LEGAL_TEXT_KINDS = ["privacy", "terms"] as const;
export type LegalTextKind = (typeof LEGAL_TEXT_KINDS)[number];
type Section = { title: string; paragraphs: string[] };
export type LegalText = { version: string; validFrom: string; sections: { fa: Section[]; en: Section[] } };

/** The newest version of each kind whose first day has come in Tehran. */
export const LEGAL_TEXT_IN_FORCE = `SELECT DISTINCT ON (kind) legal_text_version_id, kind, version_number, valid_from, sections
  FROM legal_text_version WHERE valid_from <= (NOW() AT TIME ZONE 'Asia/Tehran')::date ORDER BY kind, version_number DESC`;

/** The text in force, or null while none is published. */
export async function legalText(kind: LegalTextKind): Promise<LegalText | null> {
  const { rows } = await query<{ version: string; valid_from: string; sections: LegalText["sections"] }>(
    `SELECT version_number::text AS version, to_char(valid_from, 'YYYY-MM-DD') AS valid_from, sections
     FROM (${LEGAL_TEXT_IN_FORCE}) t WHERE kind = $1`, [kind]);
  const row = rows[0];
  return row ? { version: row.version, validFrom: row.valid_from, sections: { fa: row.sections.fa, en: row.sections.en } } : null;
}

/** What is recorded while there is no published text to refer to. */
const UNPUBLISHED = { termsVersion: "mvp-terms-1", privacyVersion: "mvp-privacy-1" };

/**
 * The versions that a new account accepts. Once both texts are published they are the ones in force, and the page has to
 * name the same two: otherwise the person read something else than what would be recorded.
 */
export async function versionsForRegistration(shown: { termsVersion?: string; privacyVersion?: string }): Promise<typeof UNPUBLISHED> {
  const { rows } = await query<{ kind: LegalTextKind; version: string }>(
    `SELECT kind, version_number::text AS version FROM (${LEGAL_TEXT_IN_FORCE}) t`);
  const version = (kind: LegalTextKind) => rows.find((row) => row.kind === kind)?.version;
  const termsVersion = version("terms");
  const privacyVersion = version("privacy");
  if (!termsVersion || !privacyVersion) return UNPUBLISHED;
  if (shown.termsVersion !== termsVersion || shown.privacyVersion !== privacyVersion) {
    throw new ConflictException({
      code: "LEGAL_TEXT_CHANGED", message: "The terms or the privacy policy have changed. Read the current texts and accept them again.",
    });
  }
  return { termsVersion, privacyVersion };
}
