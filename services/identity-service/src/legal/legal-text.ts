import { BadRequestException, ConflictException, ServiceUnavailableException } from "@nestjs/common";
import { query } from "../db";

export const LEGAL_TEXT_KINDS = ["privacy", "terms"] as const;
export type LegalTextKind = (typeof LEGAL_TEXT_KINDS)[number];
export type LegalLanguage = "fa" | "en";
type Section = { title: string; paragraphs: string[] };
export type LegalText = { version: string; validFrom: string; sections: { fa: Section[]; en: Section[] } };

const TODAY = "(NOW() AT TIME ZONE 'Asia/Tehran')::date";

/**
 * The terms and the privacy policy that are asked for: the newest version of each whose first day has come in Tehran. They
 * count only together (D-347); while one of them is missing this is empty, so nothing is asked, accepted or built on the other.
 */
export const LEGAL_TEXT_IN_FORCE = `SELECT DISTINCT ON (kind) legal_text_version_id, kind, version_number, valid_from, sections
  FROM legal_text_version WHERE valid_from <= ${TODAY}
    AND (SELECT count(DISTINCT b.kind) FROM legal_text_version b WHERE b.valid_from <= ${TODAY}) = ${LEGAL_TEXT_KINDS.length}
  ORDER BY kind, version_number DESC`;

/** A published version whose first day has come: the one in force, or number `version`. Null if there is none. */
export async function legalText(kind: LegalTextKind, version?: string): Promise<LegalText | null> {
  const { rows } = await query<{ version: string; valid_from: string; sections: LegalText["sections"] }>(
    `SELECT version_number::text AS version, to_char(valid_from, 'YYYY-MM-DD') AS valid_from, sections
     FROM legal_text_version WHERE kind = $1 AND valid_from <= ${TODAY} AND ($2::int IS NULL OR version_number = $2::int)
     ORDER BY version_number DESC LIMIT 1`, [kind, version ?? null]);
  const row = rows[0];
  return row ? { version: row.version, validFrom: row.valid_from, sections: { fa: row.sections.fa, en: row.sections.en } } : null;
}

/** Every version that has come into effect, newest first. */
export async function legalTextVersions(kind: LegalTextKind): Promise<{ version: string; validFrom: string }[]> {
  const { rows } = await query<{ version: string; valid_from: string }>(
    `SELECT version_number::text AS version, to_char(valid_from, 'YYYY-MM-DD') AS valid_from
     FROM legal_text_version WHERE kind = $1 AND valid_from <= ${TODAY} ORDER BY version_number DESC`, [kind]);
  return rows.map((row) => ({ version: row.version, validFrom: row.valid_from }));
}

export type ShownTexts = { termsVersion?: string; privacyVersion?: string; legalLanguage?: string };
export type AcceptedTexts = { termsVersion: string; privacyVersion: string; legalLanguage: LegalLanguage };

const changed = () => new ConflictException({
  code: "LEGAL_TEXT_CHANGED", message: "The terms or the privacy policy have changed. Read the current texts and accept them again.",
});

/**
 * What a new account accepts: the two texts in force, as the page showed them. Without both there is nothing to accept, so
 * nobody registers (D-347); an acceptance of a text that does not exist is never recorded.
 */
export async function versionsForRegistration(shown: ShownTexts): Promise<AcceptedTexts> {
  const { rows } = await query<{ kind: LegalTextKind; version: string }>(
    `SELECT kind, version_number::text AS version FROM (${LEGAL_TEXT_IN_FORCE}) t`);
  const version = (kind: LegalTextKind) => rows.find((row) => row.kind === kind)?.version;
  const termsVersion = version("terms");
  const privacyVersion = version("privacy");
  if (!termsVersion || !privacyVersion) {
    throw new ServiceUnavailableException({
      code: "LEGAL_TEXT_NOT_PUBLISHED", message: "Registration is not open yet: the terms and the privacy policy are not published",
    });
  }
  if (shown.termsVersion !== termsVersion || shown.privacyVersion !== privacyVersion) throw changed();
  if (shown.legalLanguage !== "fa" && shown.legalLanguage !== "en") {
    throw new BadRequestException({ code: "VALIDATION", message: "The language in which the texts were shown is missing" });
  }
  return { termsVersion, privacyVersion, legalLanguage: shown.legalLanguage };
}

/** In the transaction that creates the account. `acceptedAt`: when the person sent the ticked box. */
export async function recordRegistrationAcceptance(on: typeof query, userAccountId: string, texts: AcceptedTexts, acceptedAt: Date): Promise<void> {
  const { rowCount } = await on(
    `INSERT INTO legal_text_acceptance (user_account_id, legal_text_version_id, language, accepted_at)
     SELECT $1::uuid, legal_text_version_id, $4::text, $5::timestamptz FROM legal_text_version
     WHERE (kind = 'terms' AND version_number = $2::int) OR (kind = 'privacy' AND version_number = $3::int)`,
    [userAccountId, texts.termsVersion, texts.privacyVersion, texts.legalLanguage, acceptedAt.toISOString()]);
  if (rowCount !== 2) throw new Error("the accepted texts were not recorded");
}

/**
 * The texts in force that this account still has to accept. An acceptance
 * counts from the last version that asks everybody again. Nothing is due until both texts are published.
 */
export async function dueLegalTexts(userAccountId: string, on: typeof query = query): Promise<{ kind: LegalTextKind; version: string }[]> {
  const { rows } = await on<{ kind: LegalTextKind; version: string }>(
    `SELECT v.kind, v.version_number::text AS version FROM (${LEGAL_TEXT_IN_FORCE}) v
     WHERE NOT EXISTS (
       SELECT 1 FROM legal_text_acceptance a JOIN legal_text_version t USING (legal_text_version_id)
       WHERE a.user_account_id = $1 AND t.kind = v.kind AND t.version_number <= v.version_number
         AND t.version_number >= COALESCE((SELECT max(m.version_number) FROM legal_text_version m
           WHERE m.kind = v.kind AND m.version_number <= v.version_number AND m.requires_acceptance), 1))
     ORDER BY v.kind`, [userAccountId]);
  return rows;
}

export async function legalAcceptances(userAccountId: string) {
  const { rows } = await query<{ id: string; kind: LegalTextKind; version: string; language: LegalLanguage; accepted_at: Date }>(
    `SELECT legal_text_acceptance_id AS id, kind, version_number::text AS version, language, accepted_at
     FROM legal_text_acceptance JOIN legal_text_version USING (legal_text_version_id)
     WHERE user_account_id = $1 ORDER BY accepted_at DESC, kind`, [userAccountId]);
  return {
    due: await dueLegalTexts(userAccountId),
    accepted: rows.map(({ accepted_at, ...row }) => ({ ...row, acceptedAt: accepted_at.toISOString() })),
  };
}

/** Once per account and version; a repetition keeps the first record. Only the text in force can be accepted. */
export async function acceptLegalText(userAccountId: string, input: { kind: LegalTextKind; version: string; language: LegalLanguage }) {
  await query(
    `INSERT INTO legal_text_acceptance (user_account_id, legal_text_version_id, language)
     SELECT $1::uuid, legal_text_version_id, $4::text FROM (${LEGAL_TEXT_IN_FORCE}) v WHERE kind = $2 AND version_number = $3::int
     ON CONFLICT (user_account_id, legal_text_version_id) DO NOTHING`, [userAccountId, input.kind, input.version, input.language]);
  const { rows } = await query<{ accepted_at: Date }>(
    `SELECT a.accepted_at FROM legal_text_acceptance a JOIN (${LEGAL_TEXT_IN_FORCE}) v USING (legal_text_version_id)
     WHERE a.user_account_id = $1 AND v.kind = $2 AND v.version_number = $3::int`, [userAccountId, input.kind, input.version]);
  if (!rows[0]) throw changed();
  return { kind: input.kind, version: input.version, acceptedAt: rows[0].accepted_at.toISOString() };
}
