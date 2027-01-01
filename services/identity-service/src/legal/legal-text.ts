import { BadRequestException, ConflictException, ServiceUnavailableException } from "@nestjs/common";
import { query } from "../db";
import { registrationLimited } from "../registration-limit";

export const LEGAL_TEXT_KINDS = ["privacy", "terms"] as const;
export type LegalTextKind = (typeof LEGAL_TEXT_KINDS)[number];
export type LegalLanguage = "fa" | "en";
type Section = { title: string; paragraphs: string[] };
export type LegalText = { version: string; validFrom: string; sections: { fa: Section[]; en: Section[] } };

const TODAY = "(NOW() AT TIME ZONE 'Asia/Tehran')::date";

/** The real texts, and the test texts of Test/Stage (D-362 item 3). The tables have the same columns and share no row. */
type TextSet = { versions: string; acceptances: string; notEnded?: string };
const REAL: TextSet = { versions: "legal_text_version", acceptances: "legal_text_acceptance" };
const TEST: TextSet = { versions: "test_legal_text_version", acceptances: "test_legal_text_acceptance",
  // Registration on Stage can be ended at once; only test texts published after that count (`endTestRegistration`).
  notEnded: "published_at > COALESCE((SELECT max(ended_at) FROM test_registration_end), '-infinity')",
};

/** Test texts exist on Stage only. A service that does not know its environment has none. */
export const testTextsOpen = (env: Record<string, string | undefined> = process.env): boolean => env.HAMSU_APP_ENV === "stage";

/**
 * The terms and the privacy policy that are asked for: the newest version of each whose first day has come in Tehran. They
 * count only together (D-347); while one of them is missing this is empty, so nothing is asked, accepted or built on the other.
 */
const inForce = (set: TextSet) => `SELECT DISTINCT ON (kind) legal_text_version_id, kind, version_number, valid_from, sections
  FROM ${set.versions} WHERE valid_from <= ${TODAY} AND ${set.notEnded ?? "TRUE"}
    AND (SELECT count(DISTINCT b.kind) FROM ${set.versions} b WHERE b.valid_from <= ${TODAY} AND ${set.notEnded ?? "TRUE"}) = ${LEGAL_TEXT_KINDS.length}
  ORDER BY kind, version_number DESC`;
export const LEGAL_TEXT_IN_FORCE = inForce(REAL);
export const TEST_TEXT_IN_FORCE = inForce(TEST);

/** Where only test mailboxes register, they do it with the test texts and never with the real ones. */
const registrationSet = (): TextSet => (registrationLimited() ? TEST : REAL);

/** The test texts are for the accounts that were registered with them. Every other account, on Stage too, has only the real ones. */
async function setOf(userAccountId: string, on: typeof query = query): Promise<TextSet> {
  return testTextsOpen() && (await registeredWithTestTexts(userAccountId, on)) ? TEST : REAL;
}

export async function registeredWithTestTexts(userAccountId: string, on: typeof query = query): Promise<boolean> {
  const { rows } = await on<{ known: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM ${TEST.acceptances} WHERE user_account_id = $1) AS known`, [userAccountId]);
  return rows[0].known;
}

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

/** `testTexts`: the page showed the test texts. Both sets count from version 1, so the numbers alone do not say which was read. */
export type ShownTexts = { termsVersion?: string; privacyVersion?: string; legalLanguage?: string; testTexts?: unknown };
export type AcceptedTexts = { termsVersion: string; privacyVersion: string; legalLanguage: LegalLanguage; testTexts?: true };

const changed = () => new ConflictException({
  code: "LEGAL_TEXT_CHANGED", message: "The terms or the privacy policy have changed. Read the current texts and accept them again.",
});

const notPublished = () => new ServiceUnavailableException({
  code: "LEGAL_TEXT_NOT_PUBLISHED", message: "Registration is not open yet: the terms and the privacy policy are not published",
});

/** Stop control of Test/Stage: refuses a registration code while the test texts are not in force. Nothing is checked elsewhere. */
export async function requireTestRegistrationOpen(on: typeof query = query): Promise<void> {
  if (!registrationLimited()) return;
  const open = testTextsOpen() && ((await on(`SELECT 1 FROM (${TEST_TEXT_IN_FORCE}) t`)).rowCount ?? 0) > 0;
  if (!open) throw notPublished();
}

/** Ends every test text published so far. Registration on Stage opens again only when both are published anew. */
export async function endTestRegistration(operatorId: string, reason: string): Promise<{ endedAt: string }> {
  if (!testTextsOpen()) throw new ConflictException({ code: "TEST_TEXTS_CLOSED", message: "Test texts exist on Test/Stage only" });
  const { rows: [row] } = await query<{ ended_at: Date }>(
    `INSERT INTO test_registration_end (ended_by, reason) VALUES ($1, $2) RETURNING ended_at`, [operatorId, reason]);
  return { endedAt: row.ended_at.toISOString() };
}

/** Both test texts for the registration page. The caller has checked that the address is a test mailbox. */
export async function testTextsForRegistration(): Promise<{ test: true; terms: LegalText; privacy: LegalText }> {
  const rows = testTextsOpen() ? (await query<{ kind: LegalTextKind; version: string; valid_from: string; sections: LegalText["sections"] }>(
    `SELECT kind, version_number::text AS version, to_char(valid_from, 'YYYY-MM-DD') AS valid_from, sections FROM (${TEST_TEXT_IN_FORCE}) t`)).rows : [];
  const text = (kind: LegalTextKind): LegalText => {
    const row = rows.find((entry) => entry.kind === kind);
    if (!row) throw notPublished();
    return { version: row.version, validFrom: row.valid_from, sections: { fa: row.sections.fa, en: row.sections.en } };
  };
  return { test: true, terms: text("terms"), privacy: text("privacy") };
}

/** The words of a test text that this account accepted or has to accept. Null for any other. */
export async function ownTestText(userAccountId: string, kind: LegalTextKind, version: string): Promise<LegalText | null> {
  const asked = (await setOf(userAccountId)) === TEST;
  const { rows: [row] } = await query<{ valid_from: string; sections: LegalText["sections"] }>(
    `SELECT to_char(v.valid_from, 'YYYY-MM-DD') AS valid_from, v.sections FROM ${TEST.versions} v
     WHERE v.kind = $2 AND v.version_number = $3::int
       AND (EXISTS (SELECT 1 FROM ${TEST.acceptances} a WHERE a.user_account_id = $1 AND a.legal_text_version_id = v.legal_text_version_id)
         OR ($4::boolean AND v.legal_text_version_id IN (SELECT legal_text_version_id FROM (${TEST_TEXT_IN_FORCE}) t)))`,
    [userAccountId, kind, version, asked]);
  return row ? { version, validFrom: row.valid_from, sections: { fa: row.sections.fa, en: row.sections.en } } : null;
}

/**
 * What a new account accepts: the two texts in force, as the page showed them. Without both there is nothing to accept, so
 * nobody registers (D-347); an acceptance of a text that does not exist is never recorded.
 */
export async function versionsForRegistration(shown: ShownTexts): Promise<AcceptedTexts> {
  const set = registrationSet();
  const rows = set === TEST && !testTextsOpen() ? [] : (await query<{ kind: LegalTextKind; version: string }>(
    `SELECT kind, version_number::text AS version FROM (${inForce(set)}) t`)).rows;
  const version = (kind: LegalTextKind) => rows.find((row) => row.kind === kind)?.version;
  const termsVersion = version("terms");
  const privacyVersion = version("privacy");
  if (!termsVersion || !privacyVersion) throw notPublished();
  if ((shown.testTexts === true) !== (set === TEST)) throw changed();
  if (shown.termsVersion !== termsVersion || shown.privacyVersion !== privacyVersion) throw changed();
  if (shown.legalLanguage !== "fa" && shown.legalLanguage !== "en") {
    throw new BadRequestException({ code: "VALIDATION", message: "The language in which the texts were shown is missing" });
  }
  return { termsVersion, privacyVersion, legalLanguage: shown.legalLanguage, ...(set === TEST ? { testTexts: true as const } : {}) };
}

/** In the transaction that creates the account. `acceptedAt`: when the person sent the ticked box. */
export async function recordRegistrationAcceptance(on: typeof query, userAccountId: string, texts: AcceptedTexts, acceptedAt: Date): Promise<void> {
  const set = registrationSet();
  const { rowCount } = await on(
    `INSERT INTO ${set.acceptances} (user_account_id, legal_text_version_id, language, accepted_at)
     SELECT $1::uuid, legal_text_version_id, $4::text, $5::timestamptz FROM ${set.versions}
     WHERE (kind = 'terms' AND version_number = $2::int) OR (kind = 'privacy' AND version_number = $3::int)`,
    [userAccountId, texts.termsVersion, texts.privacyVersion, texts.legalLanguage, acceptedAt.toISOString()]);
  if (rowCount !== 2) throw new Error("the accepted texts were not recorded");
}

/**
 * The texts in force that this account still has to accept. An acceptance
 * counts from the last version that asks everybody again. Nothing is due until both texts are published.
 */
export async function dueLegalTexts(userAccountId: string, on: typeof query = query): Promise<{ kind: LegalTextKind; version: string }[]> {
  return dueOf(await setOf(userAccountId, on), userAccountId, on);
}

async function dueOf(set: TextSet, userAccountId: string, on: typeof query = query): Promise<{ kind: LegalTextKind; version: string }[]> {
  const { rows } = await on<{ kind: LegalTextKind; version: string }>(
    `SELECT v.kind, v.version_number::text AS version FROM (${inForce(set)}) v
     WHERE NOT EXISTS (
       SELECT 1 FROM ${set.acceptances} a JOIN ${set.versions} t USING (legal_text_version_id)
       WHERE a.user_account_id = $1 AND t.kind = v.kind AND t.version_number <= v.version_number
         AND t.version_number >= COALESCE((SELECT max(m.version_number) FROM ${set.versions} m
           WHERE m.kind = v.kind AND m.version_number <= v.version_number AND m.requires_acceptance), 1))
     ORDER BY v.kind`, [userAccountId]);
  return rows;
}

/** `test`: a text of the test on Test/Stage, which is no acceptance of a real one. */
export async function legalAcceptances(userAccountId: string) {
  const own = (set: TextSet) => `SELECT legal_text_acceptance_id AS id, kind, version_number::text AS version, language, accepted_at, ${set === TEST} AS test
     FROM ${set.acceptances} JOIN ${set.versions} USING (legal_text_version_id) WHERE user_account_id = $1`;
  const { rows } = await query<{ id: string; kind: LegalTextKind; version: string; language: LegalLanguage; accepted_at: Date; test: boolean }>(
    `${own(REAL)} UNION ALL ${own(TEST)} ORDER BY accepted_at DESC, kind`, [userAccountId]);
  const set = await setOf(userAccountId);
  return {
    due: (await dueOf(set, userAccountId)).map((row) => ({ ...row, test: set === TEST })),
    accepted: rows.map(({ accepted_at, ...row }) => ({ ...row, acceptedAt: accepted_at.toISOString() })),
  };
}

/**
 * Once per account and version; a repetition keeps the first record. Only the text in force can be accepted. `test` says
 * which text the page showed; it has to be the one that is asked of this account.
 */
export async function acceptLegalText(userAccountId: string, input: { kind: LegalTextKind; version: string; language: LegalLanguage; test?: boolean }) {
  const set = await setOf(userAccountId);
  const test = set === TEST;
  if ((input.test === true) !== test) throw changed();
  await query(
    `INSERT INTO ${set.acceptances} (user_account_id, legal_text_version_id, language)
     SELECT $1::uuid, legal_text_version_id, $4::text FROM (${inForce(set)}) v WHERE kind = $2 AND version_number = $3::int
     ON CONFLICT (user_account_id, legal_text_version_id) DO NOTHING`, [userAccountId, input.kind, input.version, input.language]);
  const { rows } = await query<{ accepted_at: Date }>(
    `SELECT a.accepted_at FROM ${set.acceptances} a JOIN (${inForce(set)}) v USING (legal_text_version_id)
     WHERE a.user_account_id = $1 AND v.kind = $2 AND v.version_number = $3::int`, [userAccountId, input.kind, input.version]);
  if (!rows[0]) throw changed();
  return { kind: input.kind, version: input.version, test, acceptedAt: rows[0].accepted_at.toISOString() };
}
