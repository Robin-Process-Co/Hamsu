/** The foreign company path (D-209 item 3, D-290) on an isolated database. Synthetic records; no provider, store or scanner. */
import "reflect-metadata";
import { strict as assert } from "assert";
import { HttpException } from "@nestjs/common";
import { v4 as uuidv4 } from "uuid";
import { query } from "../db";
import { OtpChallengeService } from "../otp/otp-challenge.service";
import { closePool, resetIdentitySchemaForTests } from "../otp/otp-test-harness";
import { ParticipationContextService } from "../participation/participation-context.service";
import { everyAccountConsents } from "../legal/legal-text.test-helper";
import { SupportService } from "../support.service";
import { VerificationStatusService } from "../verification-status.service";
import { ForeignCompanyService, type ForeignCompanyInput } from "./foreign-company.service";
import type { ForeignCompanyFile } from "./foreign-company.status";
import { documentScanStatus, scanNextDocument, setIdentityDocumentPipeline } from "./identity-documents";
import { KycService } from "./kyc.service";

const service = new ForeignCompanyService();
const kyc = new KycService(new OtpChallengeService());
const support = new SupportService();
const view = async (user: string) => (await new VerificationStatusService().forUser(user))?.foreignCompany;
const NO_FILES = { registration: "missing", "ceo-passport": "missing", "signing-authority": "missing" };
const code = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work;
    return "ok";
  } catch (err) {
    if (!(err instanceof HttpException)) throw err;
    return (err.getResponse() as { code: string }).code;
  }
};

const INPUT = {
  registeredName: " Synthetic  Trading GmbH ", registrationNumber: "HRB ۱۲۳", registrationAuthority: "Register of Synthetic City",
  ceoPassport: { countryOfIssuance: "de", passportNumber: "c01x00t47", legalName: "Synthetic Holder", nationalities: ["DE"], birthDate: "1980-01-02", expiresOn: "2090-01-31" },
};
const FILES: ForeignCompanyFile[] = ["registration", "ceo-passport", "signing-authority"];
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const image = { bytes: PNG, declaredType: "image/png", filename: "synthetic.png" };

let seq = 0;
async function account(category: string): Promise<string> {
  const id = uuidv4();
  await query(
    `INSERT INTO user_account (user_account_id, account_category, email, email_verified_at, password_set_at, password_hash,
       registration_lifecycle, status, is_foreign, created_at, updated_at)
     VALUES ($1,$2,$3,NOW(),NOW(),'x','active_restricted','active',FALSE,NOW(),NOW())`, [id, category, `foreign${(seq += 1)}@example.test`]);
  return id;
}
async function company(country: string, ceoNationality = "DE"): Promise<string> {
  const user = await account("legal_entity_operator");
  const org = uuidv4();
  await query(
    `INSERT INTO organization (organization_id, legal_name, country_of_incorporation, company_registration_info, created_at, updated_at)
     VALUES ($1,'Synthetic Trading',$2,'synthetic',NOW(),NOW())`, [org, country]);
  await query(
    `INSERT INTO organization_operator (user_account_id, organization_id, ceo_full_name, ceo_first_name, ceo_last_name, ceo_nationality_country_code, created_at)
     VALUES ($1,$2,'Synthetic Holder','Synthetic','Holder',$3,NOW())`, [user, org, ceoNationality]);
  return user;
}
type Case = { id: string; case_kind: string; status: string };
const cases = async (user: string) => Object.fromEntries((await query<Case>(
  `SELECT verification_case_id AS id, case_kind, status FROM verification_case WHERE user_account_id = $1`, [user])).rows.map((c) => [c.case_kind, c]));
const setCase = (user: string, kind: string, status: string) =>
  query(`UPDATE verification_case SET status = $3 WHERE user_account_id = $1 AND case_kind = $2`, [user, kind, status]);
const submissions = async (user: string) => (await query(
  `SELECT registered_name, country_of_incorporation, registration_number, registration_authority, ceo_legal_name, ceo_passport_country, ceo_passport_number
     FROM foreign_company_submission WHERE user_account_id = $1 ORDER BY submitted_at`, [user])).rows;
const documents = async (user: string) => (await query<{ document_code: string; case_kind: string; scan_status: string; superseded: boolean }>(
  `SELECT d.document_code, c.case_kind, d.scan_status, d.superseded_at IS NOT NULL AS superseded
     FROM verification_document d JOIN verification_case c USING (verification_case_id) WHERE c.user_account_id = $1 ORDER BY d.uploaded_at`, [user])).rows;

async function run() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required for foreign-company.test.ts");
  await resetIdentitySchemaForTests();
  await everyAccountConsents();

  // Who may take this path.
  assert.equal(await code(service.submit(await account("non_iranian_individual"), INPUT)), "CATEGORY_MISMATCH");
  assert.equal(await code(service.submit(await company("IR"), INPUT)), "COMPANY_PATH_MISMATCH");
  assert.equal(await code(service.submit(await company("Germany"), INPUT)), "COMPANY_PATH_MISMATCH", "a country from before the codes");
  assert.equal(await code(service.submit(await company("DE", "IR"), INPUT)), "CEO_STEP_NOT_AVAILABLE");

  assert.deepEqual(await view(await company("DE", "IR")), { ceoStepAvailable: false, submitted: false, uploadsOpen: false, files: NO_FILES });
  assert.deepEqual([await view(await company("IR")), await view(await company("Germany")), await view(await account("iranian_individual"))], [null, null, null]);

  const user = await company("DE");
  assert.deepEqual(await view(user), { ceoStepAvailable: true, submitted: false, uploadsOpen: false, files: NO_FILES });
  // The Iranian form is not for this company, before and after a submission.
  assert.equal(await code(kyc.submitCompanyVerification(user, { companyNationalId: "10101010101", ceoNationalCode: "0087654321" })), "COMPANY_PATH_MISMATCH");
  const wrong: Array<[Partial<ForeignCompanyInput>, string]> = [
    [{ registeredName: undefined }, "VALIDATION"], [{ registrationAuthority: undefined }, "VALIDATION"], [{ ceoPassport: undefined }, "VALIDATION"],
    [{ registeredName: "123" }, "VALIDATION"], [{ registeredName: "a<b" }, "VALIDATION"], [{ registrationAuthority: " " }, "VALIDATION"],
    [{ registrationNumber: "" }, "VALIDATION"], [{ registrationNumber: "#1" }, "VALIDATION"],
    [{ ceoPassport: { ...INPUT.ceoPassport, countryOfIssuance: "IR" } }, "VALIDATION"],
    [{ ceoPassport: { ...INPUT.ceoPassport, nationalities: ["DE", "IR"] } }, "IRANIAN_PATH_REQUIRED"],
    [{ ceoPassport: { ...INPUT.ceoPassport, expiresOn: "2020-01-01" } }, "PASSPORT_EXPIRED"],
  ];
  for (const [part, expected] of wrong) assert.equal(await code(service.submit(user, { ...INPUT, ...part })), expected, JSON.stringify(part));
  assert.equal((await query(`SELECT 1 FROM foreign_company_submission`)).rowCount, 0);
  assert.equal((await query(`SELECT 1 FROM verification_case`)).rowCount, 0, "nothing refused leaves a case");

  // Three cases for a person's review, and no Iranian identifier anywhere.
  const both = await Promise.allSettled([service.submit(user, INPUT), service.submit(user, INPUT)]);
  assert.deepEqual(both.map((r) => r.status).sort(), ["fulfilled", "rejected"], "two at once are one submission");
  assert.deepEqual(Object.values(await cases(user)).map((c) => [c.case_kind, c.status]).sort(),
    [["authority", "under_review"], ["ceo_kyc", "under_review"], ["company_kyb", "under_review"]]);
  const stated = {
    registered_name: "Synthetic Trading GmbH", country_of_incorporation: "DE", registration_number: "HRB 123", registration_authority: "Register of Synthetic City",
    ceo_legal_name: "Synthetic Holder", ceo_passport_country: "DE", ceo_passport_number: "C01X00T47",
  };
  assert.deepEqual(await submissions(user), [stated]);
  assert.deepEqual((await query(
    `SELECT o.company_national_id, op.ceo_national_code, op.ceo_identity_evidence_at FROM organization_operator op JOIN organization o USING (organization_id)
      WHERE op.user_account_id = $1`, [user])).rows, [{ company_national_id: null, ceo_national_code: null, ceo_identity_evidence_at: null }]);
  assert.deepEqual((await query(`SELECT status, is_active_v1 FROM representative_authority WHERE user_account_id = $1`, [user])).rows, [{ status: "pending", is_active_v1: false }]);
  await assert.rejects(query(`UPDATE foreign_company_submission SET registered_name = 'x'`), { code: "23001" });
  await assert.rejects(query(`DELETE FROM foreign_company_submission`), { code: "23001" });
  assert.equal(await code(kyc.submitCompanyVerification(user, { companyNationalId: "10101010101", ceoNationalCode: "0087654321" })), "COMPANY_PATH_MISMATCH");

  // Nobody can decide, return or activate such a case yet, and it opens no participation.
  for (const { id } of Object.values(await cases(user))) {
    for (const work of [
      () => support.decideVerificationCase("reviewer", { verificationCaseId: id, outcome: "approved", reason: "Reviewed" }),
      () => support.decideVerificationCase("reviewer", { verificationCaseId: id, outcome: "rejected", reason: "Reviewed" }),
      () => support.requestMissingInformation("reviewer", { verificationCaseId: id, reason: "Reviewed", authorizationBasis: "kyc:preliminary:review" }),
      () => support.activateApprovedRepresentative("reviewer", { verificationCaseId: id, reason: "Reviewed", identityEvidenceAt: new Date() }),
    ]) assert.equal(await code(work()), "CASE_KIND_NOT_REVIEWABLE");
  }
  assert.deepEqual([...new Set(Object.values(await cases(user)).map((c) => c.status))], ["under_review"]);
  const context = await new ParticipationContextService().forAccount(user);
  assert.deepEqual([context.partyId, context.verified, context.organizer.allowed, context.participant.allowed], [null, false, false, false]);

  // The CEO's passport is no key: like an Iranian CEO's national code it may also stand on a personal account and at another company.
  const own = await account("non_iranian_individual");
  await kyc.submitPassport(own, INPUT.ceoPassport);
  await service.submit(await company("AE"), INPUT);
  assert.equal(await code(kyc.submitPassport(await account("non_iranian_individual"), INPUT.ceoPassport)), "DUPLICATE_PASSPORT", "personal accounts stay unique");
  assert.equal((await query(`SELECT 1 FROM passport_document`)).rowCount, 1);

  // What an operator sees of the scan: no scanner, no file. A scanner that is named but silent is told apart.
  const scan = async () => { const { accepting, scanner, files, oldestWaitingAt } = await documentScanStatus(); return [accepting, scanner.condition, files, oldestWaitingAt !== null]; };
  assert.deepEqual(await scan(), [false, "not_configured", { pending: 0, failed: 0, clean: 0, infected: 0 }, false]);
  Object.assign(process.env, { CLAMAV_HOST: "127.0.0.1", CLAMAV_PORT: "1", CLAMAV_MAX_SIGNATURE_AGE_HOURS: "72" });
  assert.deepEqual((await scan()).slice(0, 2), [false, "unreachable"]);
  for (const name of ["CLAMAV_HOST", "CLAMAV_PORT", "CLAMAV_MAX_SIGNATURE_AGE_HOURS"]) delete process.env[name];

  // Files: closed without a scanner, as on every host.
  assert.equal(await code(service.submitFile(user, "registration", image)), "DOCUMENT_STORAGE_UNAVAILABLE");
  let clean = true;
  let atStore: (() => Promise<unknown>) | null = null;
  const kept = new Map<string, Buffer>();
  setIdentityDocumentPipeline({
    storage: { put: async (key, bytes) => { await atStore?.(); kept.set(key, bytes); }, get: async (key) => kept.get(key)! },
    scanner: { scan: async () => ({ clean }) as { clean: true } | { clean: false } },
  });
  assert.equal(await code(service.submitFile(await company("DE"), "registration", image)), "COMPANY_DETAILS_REQUIRED");
  assert.equal(await code(service.submitFile(user, "registration", { ...image, declaredType: "application/pdf" })), "DOCUMENT_TYPE_NOT_ALLOWED");
  for (const name of FILES) {
    const twice = await Promise.all([code(service.submitFile(user, name, image)), code(service.submitFile(user, name, image))]);
    assert.deepEqual(twice.sort(), ["CASE_UNDER_REVIEW", "ok"], name);
  }
  assert.deepEqual(await documents(user), [
    { document_code: "company_registration", case_kind: "company_kyb", scan_status: "pending", superseded: false },
    { document_code: "ceo_passport", case_kind: "ceo_kyc", scan_status: "pending", superseded: false },
    { document_code: "signing_authority", case_kind: "authority", scan_status: "pending", superseded: false },
  ]);
  assert.deepEqual(await view(user), { ceoStepAvailable: true, submitted: true, uploadsOpen: true, files: { registration: "scanning", "ceo-passport": "scanning", "signing-authority": "scanning" } });
  assert.deepEqual((await scan()).slice(2), [{ pending: 3, failed: 0, clean: 0, infected: 0 }, true]);
  // A refused file may be replaced; a clean one may not.
  clean = false;
  assert.equal(await scanNextDocument(), "infected");
  clean = true;
  assert.equal((await view(user))?.files.registration, "infected");
  assert.equal(await code(service.submitFile(user, "registration", image)), "ok");
  for (let i = 0; i < 3; i += 1) assert.equal(await scanNextDocument(), "clean");
  assert.deepEqual((await scan()).slice(2), [{ pending: 0, failed: 0, clean: 3, infected: 1 }, false]);
  assert.equal(await code(service.submitFile(user, "registration", image)), "CASE_UNDER_REVIEW");

  // Returned: only the open case takes new values, and it needs its file again. The other ones stay as they are.
  await setCase(user, "company_kyb", "correction_required");
  await setCase(user, "ceo_kyc", "approved");
  assert.equal(await code(service.submitFile(user, "registration", image)), "COMPANY_DETAILS_REQUIRED");
  assert.equal(await code(service.submit(user, { ...INPUT, ceoPassport: { ...INPUT.ceoPassport, passportNumber: "OTHER001" } })), "IDENTIFIERS_LOCKED");
  assert.deepEqual(await service.submit(user, { registrationNumber: "HRB 456" }),
    { companyKybStatus: "under_review", ceoStatus: "approved", authorityStatus: "under_review" });
  assert.deepEqual(await submissions(user), [stated, { ...stated, registration_number: "HRB 456" }], "the earlier one is kept, and what was left out stays");
  assert.deepEqual((await view(user))?.files, { registration: "missing", "ceo-passport": "clean", "signing-authority": "clean" });
  assert.equal(await code(service.submitFile(user, "registration", image)), "ok");
  assert.equal(await code(service.submitFile(user, "ceo-passport", image)), "CASE_APPROVED");
  assert.deepEqual((await documents(user)).filter((d) => d.document_code === "company_registration").map((d) => [d.scan_status, d.superseded]),
    [["infected", true], ["clean", true], ["pending", false]]);
  assert.deepEqual((await documents(user)).filter((d) => d.document_code !== "company_registration").map((d) => d.superseded), [false, false]);
  assert.equal(await code(service.submit(user, INPUT)), "CASE_UNDER_REVIEW");

  // Returned and submitted again while a file is on its way: that file belongs to the earlier submission.
  const moving = await company("DE");
  await service.submit(moving, INPUT);
  atStore = async () => {
    await setCase(moving, "authority", "correction_required");
    await service.submit(moving, INPUT);
  };
  assert.equal(await code(service.submitFile(moving, "signing-authority", image)), "COMPANY_DETAILS_REQUIRED");
  atStore = null;
  assert.deepEqual((await documents(moving)).map((d) => [d.scan_status, d.superseded]), [["lost", true]]);
  assert.equal(await code(service.submitFile(moving, "signing-authority", image)), "ok");

  // A request that ended without a word blocks for five minutes only.
  await query(`UPDATE verification_document SET scan_status = 'receiving' WHERE scan_status = 'pending'`);
  assert.equal(await code(service.submitFile(moving, "signing-authority", image)), "CASE_UNDER_REVIEW");
  await query(`UPDATE verification_document SET uploaded_at = NOW() - INTERVAL '6 minutes' WHERE scan_status = 'receiving'`);
  assert.equal(await code(service.submitFile(moving, "signing-authority", image)), "ok");

  // Only the evidence of signing authority was returned: nothing has to be typed again.
  const evidence = await company("DE");
  await service.submit(evidence, INPUT);
  await setCase(evidence, "authority", "correction_required");
  assert.equal((await service.submit(evidence, {})).authorityStatus, "under_review");
  assert.deepEqual((await submissions(evidence))[1], stated);

  // Rejected cases stay closed.
  const decided = await company("DE");
  await service.submit(decided, INPUT);
  await setCase(decided, "company_kyb", "rejected");
  await setCase(decided, "ceo_kyc", "rejected");
  await setCase(decided, "authority", "rejected");
  assert.equal(await code(service.submit(decided, INPUT)), "CASE_REJECTED");

  // A rejected case of the company closes the CEO's correction; the other case of the company stays open.
  for (const kind of ["company_kyb", "authority"]) {
    const refused = await company("DE");
    await service.submit(refused, INPUT);
    await setCase(refused, kind, "rejected");
    await setCase(refused, "ceo_kyc", "correction_required");
    assert.equal(await code(service.submit(refused, INPUT)), "CASE_REJECTED", kind);
    assert.equal((await cases(refused)).ceo_kyc.status, "correction_required");
    const other = kind === "authority" ? "company_kyb" : "authority";
    await setCase(refused, other, "correction_required");
    assert.equal(await code(service.submit(refused, { ceoPassport: { ...INPUT.ceoPassport, passportNumber: "OTHER001" } })), "IDENTIFIERS_LOCKED");
    assert.equal((await service.submit(refused, {})).ceoStatus, "correction_required");
    assert.equal((await cases(refused))[other].status, "under_review");
  }

  setIdentityDocumentPipeline(undefined);
  await closePool();
  console.log("foreign-company.test.ts: ok");
}

run().catch(async (err) => {
  console.error(err);
  await closePool().catch(() => undefined);
  process.exit(1);
});
