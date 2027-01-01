/** Synthetic published texts for tests on an isolated database. */
import { query } from "../db";
import { IDENTITY_CONSENT_KINDS, type IdentityConsentKind } from "./identity-consent";
import type { LegalTextKind } from "./legal-text";

const words = (name: string) => [{ title: `Synthetic ${name}`, paragraphs: [`Synthetic text of ${name}.`] }];

/** `startsIn`: days from today in Tehran. `asksAgain`: earlier acceptances do not count for it. */
export async function publishLegalText(kind: LegalTextKind, number: number, startsIn = 0, asksAgain = true): Promise<string> {
  const { rows } = await query<{ id: string }>(
    `INSERT INTO legal_text_version (kind, version_number, sections, valid_from, requires_acceptance, published_by, approval_reference)
     VALUES ($1,$2,$3,(NOW() AT TIME ZONE 'Asia/Tehran')::date + $4::int,$5,'synthetic','synthetic') RETURNING legal_text_version_id AS id`,
    [kind, number, JSON.stringify({ fa: words(`${kind} ${number} fa`), en: words(`${kind} ${number} en`) }), startsIn, asksAgain]);
  return rows[0].id;
}

/** Both texts are published; the answer is what the registration page sends with them. */
export async function publishRegistrationTexts() {
  await publishLegalText("privacy", 1);
  await publishLegalText("terms", 1);
  return { termsVersion: "1", privacyVersion: "1", legalLanguage: "fa" as const };
}

/** Both test texts of Stage, as the Super Admin would have published them. */
export async function publishTestTexts(number = 1, asksAgain = true) {
  for (const kind of ["privacy", "terms"]) {
    await query(
      `INSERT INTO test_legal_text_version (kind, version_number, sections, valid_from, requires_acceptance, published_by, approval_reference)
       VALUES ($1,$2,$3,(NOW() AT TIME ZONE 'Asia/Tehran')::date,$4,'synthetic','D-362')`,
      [kind, number, JSON.stringify({ fa: [{ title: `[آزمایشی] ${kind} ${number}`, paragraphs: ["متن آزمایشی"] }], en: [{ title: `[TEST] ${kind} ${number}`, paragraphs: ["Test text"] }] }), asksAgain]);
  }
  return { termsVersion: String(number), privacyVersion: String(number), legalLanguage: "fa" as const, testTexts: true as const };
}

/** An account as registration on Stage leaves it. */
export async function acceptTestTexts(userAccountId: string): Promise<void> {
  await query(`INSERT INTO test_legal_text_acceptance (user_account_id, legal_text_version_id, language) SELECT $1, legal_text_version_id, 'fa' FROM test_legal_text_version`, [userAccountId]);
}

export async function publishConsent(kind: IdentityConsentKind, number: number, privacyId: string, startsIn = 0): Promise<string> {
  const { rows } = await query<{ id: string }>(
    `INSERT INTO identity_consent_version (kind, version_number, text_fa, text_en, checkbox_fa, checkbox_en, privacy_version_id, effective_at, published_by, approval_reference)
     VALUES ($1::text, $2::int, 'متن ' || $2::text, 'Text ' || $2::text || E'\\nC:\\\\second line', 'می‌پذیرم', 'I agree', $3,
       NOW() + $4 * INTERVAL '1 day', 'synthetic', 'synthetic') RETURNING identity_consent_version_id AS id`,
    [kind, number, privacyId, startsIn]);
  return rows[0].id;
}

/** For tests of other steps: the texts are published, and every account created from now on has accepted them. */
export async function everyAccountConsents(): Promise<void> {
  const privacyId = await publishLegalText("privacy", 1);
  await publishLegalText("terms", 1);
  for (const kind of IDENTITY_CONSENT_KINDS) await publishConsent(kind, 1, privacyId);
  await query(`CREATE OR REPLACE FUNCTION synthetic_consent() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      INSERT INTO identity_consent_acceptance (user_account_id, identity_consent_version_id, privacy_version_id, language, shown_sha256)
        SELECT NEW.user_account_id, identity_consent_version_id, privacy_version_id, 'fa', shown_fa_sha256 FROM identity_consent_version;
      INSERT INTO legal_text_acceptance (user_account_id, legal_text_version_id, language) SELECT NEW.user_account_id, legal_text_version_id, 'fa' FROM legal_text_version;
      RETURN NULL;
    END $$;
    CREATE TRIGGER synthetic_consent AFTER INSERT ON user_account FOR EACH ROW EXECUTE FUNCTION synthetic_consent();`);
}
