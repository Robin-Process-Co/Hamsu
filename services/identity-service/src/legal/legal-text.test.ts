/** Published legal texts and the consent before identity material, on an isolated database. Synthetic texts and accounts. */
import "reflect-metadata";
import { strict as assert } from "assert";
import { createHash } from "crypto";
import { HttpException, ValidationPipe } from "@nestjs/common";
import { v4 as uuidv4 } from "uuid";
import { query } from "../db";
import { OtpChallengeService } from "../otp/otp-challenge.service";
import { closePool, resetIdentitySchemaForTests } from "../otp/otp-test-harness";
import { ForeignCompanyService } from "../kyc/foreign-company.service";
import { KycService } from "../kyc/kyc.service";
import { ParticipationContextService } from "../participation/participation-context.service";
import { IdentityConsentController } from "./legal.controller";
import { IdentityConsentService, requireIdentityConsent } from "./identity-consent";
import { acceptLegalText, dueLegalTexts, legalAcceptances, legalText, legalTextVersions, versionsForRegistration } from "./legal-text";
import { publishConsent, publishLegalText } from "./legal-text.test-helper";

const consents = new IdentityConsentService();
async function code(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return "ok";
  } catch (err) {
    if (!(err instanceof HttpException)) throw err;
    return (err.getResponse() as { code: string }).code;
  }
}
async function account(): Promise<string> {
  const id = uuidv4();
  await query(
    `INSERT INTO user_account (user_account_id, account_category, email, email_verified_at, password_set_at, password_hash,
       registration_lifecycle, status, is_foreign, created_at, updated_at)
     VALUES ($1,'non_iranian_individual',$2,NOW(),NOW(),'x','active_restricted','active',TRUE,NOW(),NOW())`, [id, `${id}@example.test`]);
  return id;
}

async function run() {
  await resetIdentitySchemaForTests();
  const user = await account();
  const other = await account();
  const contexts = new ParticipationContextService();
  const asked = async (id: string) => (await contexts.forAccount(id)).participant.reasons.includes("LEGAL_TEXT_NOT_ACCEPTED");

  // Nothing is published: nobody registers, nothing is recorded as accepted, and no identity material is taken.
  assert.deepEqual([await legalText("privacy"), await legalText("terms")], [null, null]);
  assert.equal(await code(versionsForRegistration({})), "LEGAL_TEXT_NOT_PUBLISHED");
  assert.equal(await code(versionsForRegistration({ termsVersion: "1", privacyVersion: "1", legalLanguage: "fa" })), "LEGAL_TEXT_NOT_PUBLISHED");
  assert.equal(await code(acceptLegalText(user, { kind: "terms", version: "1", language: "fa" })), "LEGAL_TEXT_CHANGED");
  assert.deepEqual(await legalAcceptances(user), { due: [], accepted: [] });
  assert.equal(await asked(user), false);
  assert.deepEqual(await consents.current(user, "passport"), { kind: "passport", version: null, acceptedAt: null });
  assert.equal(await code(requireIdentityConsent(user, "passport")), "CONSENT_NOT_AVAILABLE");
  assert.equal(await code(consents.accept(user, { kind: "passport", versionId: uuidv4(), language: "fa" })), "CONSENT_VERSION_CHANGED");

  // A text counts from its first day on. Registration changes when both are in force.
  const privacy = await publishLegalText("privacy", 1);
  await publishLegalText("privacy", 2, 1);
  const today = (await query<{ d: string }>(`SELECT to_char(NOW() AT TIME ZONE 'Asia/Tehran', 'YYYY-MM-DD') AS d`)).rows[0].d;
  assert.deepEqual(await legalText("privacy"), {
    version: "1", validFrom: today,
    sections: {
      fa: [{ title: "Synthetic privacy 1 fa", paragraphs: ["Synthetic text of privacy 1 fa."] }],
      en: [{ title: "Synthetic privacy 1 en", paragraphs: ["Synthetic text of privacy 1 en."] }],
    },
  });
  assert.equal(await legalText("privacy", "2"), null, "published and not in effect yet");
  assert.equal(await code(versionsForRegistration({ privacyVersion: "1", legalLanguage: "fa" })), "LEGAL_TEXT_NOT_PUBLISHED");
  // One text alone asks nobody, is accepted by nobody and carries no consent.
  const early = await publishConsent("company_documents", 1, privacy);
  assert.deepEqual(await legalAcceptances(user), { due: [], accepted: [] });
  assert.equal(await asked(user), false);
  assert.equal(await code(acceptLegalText(user, { kind: "privacy", version: "1", language: "fa" })), "LEGAL_TEXT_CHANGED");
  assert.equal(await code(consents.accept(user, { kind: "company_documents", versionId: early, language: "fa" })), "CONSENT_VERSION_CHANGED");
  assert.equal(await code(requireIdentityConsent(user, "company_documents")), "CONSENT_NOT_AVAILABLE");
  await publishLegalText("terms", 1);
  assert.equal(await code(requireIdentityConsent(user, "company_documents")), "CONSENT_REQUIRED");
  assert.equal(await code(versionsForRegistration({})), "LEGAL_TEXT_CHANGED");
  assert.equal(await code(versionsForRegistration({ termsVersion: "1" })), "LEGAL_TEXT_CHANGED");
  assert.equal(await code(versionsForRegistration({ termsVersion: "1", privacyVersion: "2" })), "LEGAL_TEXT_CHANGED");
  assert.equal(await code(versionsForRegistration({ termsVersion: "1", privacyVersion: "1" })), "VALIDATION");
  const registration = { termsVersion: "1", privacyVersion: "1", legalLanguage: "en" };
  assert.deepEqual(await versionsForRegistration(registration), registration);

  // An account from before is asked; each text once, only the one in force, and a correction of wording asks nobody again.
  assert.deepEqual(await dueLegalTexts(user), [{ kind: "privacy", version: "1" }, { kind: "terms", version: "1" }]);
  assert.equal(await asked(user), true);
  const agreed = await Promise.all(["fa", "en"].map((language) => acceptLegalText(user, { kind: "terms", version: "1", language: language as "fa" })));
  assert.deepEqual(agreed[0], agreed[1]);
  assert.equal(await asked(user), true);
  assert.equal(await code(acceptLegalText(user, { kind: "privacy", version: "2", language: "fa" })), "LEGAL_TEXT_CHANGED");
  await acceptLegalText(user, { kind: "privacy", version: "1", language: "fa" });
  assert.equal(await asked(user), false);
  assert.equal(await asked(other), true);
  await publishLegalText("terms", 2, 0, false);
  assert.deepEqual(await dueLegalTexts(user), []);
  assert.deepEqual((await dueLegalTexts(other)).map((due) => due.version), ["1", "2"]);
  await publishLegalText("terms", 3);
  assert.deepEqual(await dueLegalTexts(user), [{ kind: "terms", version: "3" }]);
  assert.equal(await code(acceptLegalText(user, { kind: "terms", version: "1", language: "fa" })), "LEGAL_TEXT_CHANGED");
  await acceptLegalText(user, { kind: "terms", version: "3", language: "en" });
  const mine = await legalAcceptances(user);
  assert.deepEqual([mine.due, mine.accepted.map((row) => `${row.kind} ${row.version}`).sort()], [[], ["privacy 1", "terms 1", "terms 3"]]);

  // What was accepted stays readable.
  assert.deepEqual((await legalTextVersions("terms")).map((row) => row.version), ["3", "2", "1"]);
  assert.equal((await legalText("terms", "1"))?.sections.en[0].title, "Synthetic terms 1 en");

  // The consent: shown, accepted once, for one account and one kind.
  const first = await publishConsent("passport", 1, privacy);
  await publishConsent("passport", 2, privacy, 1);
  const shown = await consents.current(user, "passport");
  assert.deepEqual(shown, {
    kind: "passport", acceptedAt: null,
    version: { id: first, number: 1, textFa: "متن 1", textEn: "Text 1\nC:\\second line", checkboxFa: "می‌پذیرم", checkboxEn: "I agree", privacyPolicy: { version: "1" } },
  });
  assert.equal(await code(requireIdentityConsent(user, "passport")), "CONSENT_REQUIRED");
  assert.equal(await code(consents.accept(user, { kind: "identity_video", versionId: first, language: "en" })), "CONSENT_VERSION_CHANGED", "the version of another step");
  const accepted = await Promise.all(["en", "fa"].map((language) => consents.accept(user, { kind: "passport", versionId: first, language: language as "fa" })));
  assert.deepEqual(accepted[0], accepted[1]);
  assert.deepEqual(await consents.accept(user, { kind: "passport", versionId: first.toUpperCase(), language: "fa" }), accepted[0]);
  assert.equal((await consents.current(user, "passport")).acceptedAt, accepted[0].acceptedAt);
  const { rows } = await query<{ language: "fa" | "en"; shown_sha256: string; privacy_version_id: string }>(
    `SELECT language, shown_sha256, privacy_version_id FROM identity_consent_acceptance WHERE user_account_id = $1`, [user]);
  assert.equal(rows.length, 1);
  const text = rows[0].language === "fa" ? `${shown.version?.textFa}\n\n${shown.version?.checkboxFa}` : `${shown.version?.textEn}\n\n${shown.version?.checkboxEn}`;
  assert.deepEqual([rows[0].shown_sha256, rows[0].privacy_version_id], [createHash("sha256").update(text, "utf8").digest("hex"), privacy]);
  const kept = (await consents.accepted(user)).accepted;
  assert.deepEqual(kept.map((row) => [row.kind, row.number, `${row.text}\n\n${row.checkbox}`, row.privacyPolicy.version]), [["passport", 1, text, "1"]]);
  assert.equal(await code(requireIdentityConsent(user, "passport")), "ok");
  assert.equal(await code(requireIdentityConsent(other, "passport")), "CONSENT_REQUIRED");
  assert.equal(await code(requireIdentityConsent(user, "identity_video")), "CONSENT_NOT_AVAILABLE");

  // The step asks again itself, so an account without consent gets nowhere without the route in front of it.
  const image = { bytes: Buffer.from("x"), declaredType: "image/png", filename: "a.png" };
  const kyc = new KycService(new OtpChallengeService());
  assert.equal(await code(kyc.submitPassportImage(other, image)), "CONSENT_REQUIRED");
  // So do the forms: what is typed is identity material as well.
  const typed = { countryOfIssuance: "DE", passportNumber: "C01X00T47", legalName: "Synthetic Holder", nationalities: ["DE"], birthDate: "1990-05-20", expiresOn: "2090-01-31" };
  const companies = new ForeignCompanyService();
  assert.equal(await code(kyc.submitPassport(other, typed)), "CONSENT_REQUIRED");
  assert.equal(await code(companies.submit(other, { ceoPassport: typed })), "CONSENT_REQUIRED");
  assert.equal(await code(companies.submit(user, { registeredName: "Synthetic Co" })), "CONSENT_REQUIRED", "the consent of another step does not count");
  assert.equal((await query(`SELECT 1 FROM passport_document`)).rowCount, 0);
  assert.equal(await code(kyc.submitPassport(user, typed)), "ok");

  // A new text asks again, and so does a new privacy policy: until a text names it, nothing is taken.
  const third = await publishConsent("passport", 3, privacy);
  assert.equal(await code(requireIdentityConsent(user, "passport")), "CONSENT_REQUIRED");
  assert.equal(await code(consents.accept(user, { kind: "passport", versionId: first, language: "fa" })), "CONSENT_VERSION_CHANGED");
  assert.equal(await code(consents.accept(user, { kind: "passport", versionId: third, language: "fa" })), "ok");
  const newer = await publishLegalText("privacy", 3);
  assert.equal(await code(requireIdentityConsent(user, "passport")), "CONSENT_NOT_AVAILABLE");
  assert.equal(await code(consents.accept(user, { kind: "passport", versionId: third, language: "fa" })), "CONSENT_VERSION_CHANGED");
  await publishConsent("passport", 4, newer);
  assert.equal(await code(requireIdentityConsent(user, "passport")), "CONSENT_REQUIRED");

  // Nothing published or accepted changes, and a consent cannot name terms as its privacy policy.
  for (const table of ["legal_text_version", "legal_text_acceptance", "identity_consent_version", "identity_consent_acceptance"]) {
    await assert.rejects(query(`DELETE FROM ${table}`), /rows are permanent/);
  }
  await assert.rejects(query(`UPDATE legal_text_version SET sections = sections`), /rows are permanent/);
  await assert.rejects(publishLegalText("terms", 9).then((terms) => publishConsent("passport", 9, terms)), /foreign key/);
  for (const sections of ["{}", '{"fa":[],"en":[]}', '{"fa":[{"title":"a","paragraphs":["b"]}],"en":[{"title":1,"paragraphs":["b"]}]}', '{"fa":[{"title":"a","paragraphs":["b"]}],"en":[{"paragraphs":["b"]}]}', '{"fa":[{"title":"a","paragraphs":["b"]}],"en":[{"title":"a","paragraphs":[1]}]}']) {
    await assert.rejects(query(
      `INSERT INTO legal_text_version (kind, version_number, sections, valid_from, requires_acceptance, published_by, approval_reference) VALUES ('terms',99,$1,'2026-01-01',TRUE,'x','x')`, [sections]), /check constraint/, sections);
  }

  // The request: only a ticked box, a known step and a known language.
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } });
  const [metatype] = Reflect.getMetadata("design:paramtypes", IdentityConsentController.prototype, "accept");
  const good = { kind: "passport", versionId: third, language: "fa", accepted: true };
  assert.deepEqual({ ...(await pipe.transform(good, { type: "body", metatype })) }, good);
  for (const wrong of [{ accepted: false }, { accepted: "true" }, { accepted: "false" }, { accepted: undefined }, { kind: "other" }, { language: "de" }, { versionId: "1" }]) {
    await assert.rejects(pipe.transform({ ...good, ...wrong }, { type: "body", metatype }), HttpException, JSON.stringify(wrong));
  }
  console.log("legal text and identity consent tests passed");
}

run().then(closePool, async (err) => {
  console.error(err);
  await closePool();
  process.exit(1);
});
