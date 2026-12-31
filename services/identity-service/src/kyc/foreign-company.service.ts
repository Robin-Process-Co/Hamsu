import { BadRequestException, ConflictException, Injectable } from "@nestjs/common";
import { randomUUID } from "crypto";
import type { PoolClient } from "pg";
import { queryOn, withTransaction } from "../db";
import { submissionReceived } from "../outbox/identity-notice";
import { requireIdentityConsent } from "../legal/identity-consent";
import { toLatinDigits } from "../validation/iran";
import { REGISTRATION_NUMBER_PATTERN } from "../validation/legal-entity";
import { FOREIGN_COMPANY_FILES, KINDS, isForeign, type ForeignCompanyFile, type Kind } from "./foreign-company.status";
import { acceptedFile, beginFile, fileLost, fileStored, storeFile, type IdentityFile } from "./identity-documents";
import { APPLICANT_ACTIONABLE, caseClosedError, readPassport, type PassportInput } from "./kyc.service";

/** Everything the first time. Later, what is left out stays as it was submitted before. */
export type ForeignCompanyInput = {
  registeredName?: string;
  registrationNumber?: string;
  registrationAuthority?: string;
  /** Of the person registered as the CEO (D-290). */
  ceoPassport?: PassportInput;
};

/** What a reviewer has to confirm on each case. */
const PURPOSE: Record<Kind, string> = { company_kyb: "company_info", ceo_kyc: "ceo_relationship", authority: "signing_authority" };

const conflict = (code: string, message: string) => new ConflictException({ code, message });

const invalid = (field: string) => new BadRequestException({ code: "VALIDATION", message: "The value is invalid", field });

/** One line of text as it is printed on a document. */
function printed(field: string, value: string, maxLength = 200): string {
  const text = value.normalize("NFC").trim().replace(/\s+/g, " ");
  if (text.length > maxLength || !/\p{L}/u.test(text) || /[<>]|(?!\u200c)\p{C}/u.test(text)) {
    throw invalid(field);
  }
  return text;
}

type Submission = {
  registered_name: string; registration_number: string; registration_authority: string;
  ceo_legal_name: string; ceo_nationality_country_codes: string[]; ceo_birth_date: string;
  ceo_passport_country: string; ceo_passport_number: string; ceo_passport_expires_on: string;
};
const COMPANY_FIELDS = ["registered_name", "registration_number", "registration_authority"] as const;
const PASSPORT_FIELDS = ["ceo_legal_name", "ceo_nationality_country_codes", "ceo_birth_date", "ceo_passport_country", "ceo_passport_number", "ceo_passport_expires_on"] as const;

const REQUIRED: Array<[string, keyof Submission]> = [
  ["registeredName", "registered_name"], ["registrationNumber", "registration_number"],
  ["registrationAuthority", "registration_authority"], ["ceoPassport", "ceo_passport_number"],
];

function passportColumns(input: PassportInput): Omit<Submission, (typeof COMPANY_FIELDS)[number]> {
  const passport = readPassport(input);
  return {
    ceo_legal_name: passport.legalName, ceo_nationality_country_codes: passport.nationalities, ceo_birth_date: passport.birthDate,
    ceo_passport_country: passport.countryOfIssuance, ceo_passport_number: passport.passportNumber, ceo_passport_expires_on: passport.expiresOn,
  };
}
const passportOf = (s: Submission): PassportInput => ({
  legalName: s.ceo_legal_name, nationalities: s.ceo_nationality_country_codes, birthDate: s.ceo_birth_date,
  countryOfIssuance: s.ceo_passport_country, passportNumber: s.ceo_passport_number, expiresOn: s.ceo_passport_expires_on,
});

/**
 * The company path without Iranian identifiers (D-209 item 3, D-210 item 2). It calls no provider: what the
 * applicant states and the files go to a person's review. That review is not open yet, so nothing here can be
 * decided (support.service.ts), and participation stays closed (D-138).
 */
@Injectable()
export class ForeignCompanyService {
  async submit(userAccountId: string, input: ForeignCompanyInput) {
    // What is typed needs the same consent as the files that prove it.
    if (input.registeredName != null || input.registrationNumber != null || input.registrationAuthority != null) {
      await requireIdentityConsent(userAccountId, "company_documents");
    }
    if (input.ceoPassport) await requireIdentityConsent(userAccountId, "passport");
    const given: Partial<Submission> = {};
    if (input.registeredName != null) given.registered_name = printed("registeredName", input.registeredName);
    if (input.registrationNumber != null) {
      given.registration_number = toLatinDigits(input.registrationNumber).trim();
      if (!REGISTRATION_NUMBER_PATTERN.test(given.registration_number)) throw invalid("registrationNumber");
    }
    if (input.registrationAuthority != null) given.registration_authority = printed("registrationAuthority", input.registrationAuthority);
    if (input.ceoPassport) Object.assign(given, passportColumns(input.ceoPassport));
    return withTransaction(async (client) => {
      const cases = await holdCases(client, userAccountId);
      const company = await foreignCompany(client, userAccountId);
      const earlier = await newestSubmission(client, userAccountId);
      // An open CEO case does not move while a case of the company is rejected, as on the Iranian path.
      const companyRejected = cases.company_kyb?.status === "rejected" || cases.authority?.status === "rejected";
      const open = KINDS.filter((kind) => APPLICANT_ACTIONABLE.has(cases[kind]?.status ?? "not_started") && !(kind === "ceo_kyc" && companyRejected));
      const closed = KINDS.filter((kind) => !open.includes(kind));
      if (!open.length || (closed.length && !earlier)) {
        throw caseClosedError(companyRejected ? "rejected" : cases[closed[0]]!.status);
      }
      const complete = { ...earlier, ...given };
      for (const [field, column] of REQUIRED) if (!complete[column]) throw invalid(field);
      const next = complete as Submission;
      // A passport that is submitted once more must still be valid.
      if (open.includes("ceo_kyc")) passportColumns(passportOf(next));
      // What a case under review or decided was submitted with does not change under it.
      const changed = (fields: readonly (keyof Submission)[]) => fields.some((f) => String(earlier?.[f]) !== String(next[f]));
      if ((closed.includes("company_kyb") && changed(COMPANY_FIELDS)) || (closed.includes("ceo_kyc") && changed(PASSPORT_FIELDS))) {
        throw conflict("IDENTIFIERS_LOCKED", "What was submitted for a case that is closed to the applicant cannot change");
      }
      await client.query(
        `INSERT INTO foreign_company_submission (
           foreign_company_submission_id, organization_id, user_account_id, country_of_incorporation, ${Object.keys(next).join(", ")}
         ) VALUES ($1,$2,$3,$4,${Object.keys(next).map((_, i) => `$${i + 5}`).join(",")})`,
        [randomUUID(), company.organizationId, userAccountId, company.country, ...Object.values(next)],
      );
      for (const kind of open) {
        const caseId = cases[kind]?.id ?? (await openCase(client, userAccountId, company.organizationId, kind));
        await client.query(`UPDATE verification_case SET status = 'under_review', updated_at = NOW() WHERE verification_case_id = $1`, [caseId]);
        // The files of the earlier submission stay on record; this one needs its own.
        await client.query(
          `UPDATE verification_document SET superseded_at = NOW() WHERE verification_case_id = $1 AND superseded_at IS NULL`, [caseId]);
        await client.query(
          `INSERT INTO verification_check (verification_check_id, verification_case_id, check_purpose, result, recorded_at)
           VALUES ($1,$2,$3,'pending',clock_timestamp())`, [randomUUID(), caseId, PURPOSE[kind]]);
      }
      await submissionReceived(queryOn(client), userAccountId, open);
      const status = (kind: Kind) => (open.includes(kind) ? "under_review" : cases[kind]!.status);
      return { companyKybStatus: status("company_kyb"), ceoStatus: status("ceo_kyc"), authorityStatus: status("authority") };
    });
  }

  /** One file of a kind per submission; a second one only when the scan refused the first. */
  async submitFile(userAccountId: string, name: ForeignCompanyFile, file: IdentityFile) {
    await requireIdentityConsent(userAccountId, consentForCompanyFile(name));
    const accepted = await acceptedFile(file);
    const { kind, code } = FOREIGN_COMPANY_FILES[name];
    const receiving = await withTransaction(async (client) => {
      const caseId = await caseForFile(client, userAccountId, kind);
      await client.query(
        `UPDATE verification_document SET scan_status = 'lost'
          WHERE verification_case_id = $1 AND document_code = $2 AND scan_status = 'receiving' AND uploaded_at < NOW() - INTERVAL '5 minutes'`,
        [caseId, code]);
      const present = await client.query(
        `SELECT 1 FROM verification_document WHERE verification_case_id = $1 AND document_code = $2
           AND superseded_at IS NULL AND scan_status NOT IN ('infected', 'lost')`, [caseId, code]);
      if (present.rowCount) throw caseClosedError("under_review");
      return beginFile(client, file, accepted.contentType, { caseId, documentCode: code, passportId: null });
    });
    try {
      await storeFile(file, accepted, receiving);
      await withTransaction(async (client) => {
        // The case may have been decided, or returned and submitted again, while the store was writing.
        await caseForFile(client, userAccountId, kind);
        if (!(await fileStored(client, receiving))) throw submissionRequired();
      });
    } catch (err) {
      // If this fails too, the record stays 'receiving' and is given up by the next attempt.
      await fileLost(receiving).catch(() => undefined);
      throw err;
    }
    return { scanStatus: "pending" as const };
  }
}

/** The passport of the CEO is the document of a person and has the text of a passport. */
export const consentForCompanyFile = (name: string) => (name === "ceo-passport" ? "passport" : "company_documents");

const submissionRequired = () => conflict("COMPANY_DETAILS_REQUIRED", "Submit the company details first");

/** The case under review that takes a file, held until the end of the transaction. */
async function caseForFile(client: PoolClient, userAccountId: string, kind: Kind): Promise<string> {
  const held = (await holdCases(client, userAccountId))[kind];
  if (!held || APPLICANT_ACTIONABLE.has(held.status) || !(await newestSubmission(client, userAccountId))) throw submissionRequired();
  if (held.status !== "under_review") throw caseClosedError(held.status);
  return held.id;
}

/** The newest case of each kind. The locks are those of the Iranian path; the rows are what a reviewer changes. */
async function holdCases(client: PoolClient, userAccountId: string): Promise<Partial<Record<Kind, { id: string; status: string }>>> {
  const held: Partial<Record<Kind, { id: string; status: string }>> = {};
  for (const kind of KINDS) {
    await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`kyc:${userAccountId}:${kind}`]);
    const newest = await client.query<{ id: string }>(
      `SELECT verification_case_id AS id FROM verification_case WHERE user_account_id = $1 AND case_kind = $2 ORDER BY created_at DESC LIMIT 1`,
      [userAccountId, kind]);
    if (!newest.rows[0]) continue;
    const { rows } = await client.query<{ id: string; status: string }>(
      `SELECT verification_case_id AS id, status FROM verification_case WHERE verification_case_id = $1 FOR UPDATE`, [newest.rows[0].id]);
    held[kind] = rows[0];
  }
  return held;
}

async function foreignCompany(client: PoolClient, userAccountId: string): Promise<{ organizationId: string; country: string }> {
  const { rows } = await client.query<{ organization_id: string; country: string; ceo_nationality: string | null }>(
    `SELECT o.organization_id, o.country_of_incorporation AS country, op.ceo_nationality_country_code AS ceo_nationality
     FROM organization_operator op JOIN organization o USING (organization_id) JOIN user_account u USING (user_account_id)
     WHERE op.user_account_id = $1 AND u.account_category = 'legal_entity_operator'`, [userAccountId]);
  const company = rows[0];
  if (!company) throw new BadRequestException({ code: "CATEGORY_MISMATCH", message: "This verification step does not apply to this account" });
  if (!isForeign(company.country)) {
    throw conflict("COMPANY_PATH_MISMATCH", "This step is for a company registered in another country");
  }
  if (company.ceo_nationality === "IR") {
    throw conflict("CEO_STEP_NOT_AVAILABLE", "The identity step for a CEO with Iranian nationality is not available on this path yet");
  }
  return { organizationId: company.organization_id, country: company.country };
}

async function newestSubmission(client: PoolClient, userAccountId: string): Promise<Submission | null> {
  const { rows } = await client.query<Submission>(
    `SELECT registered_name, registration_number, registration_authority, ceo_legal_name, ceo_nationality_country_codes,
            ceo_birth_date::text, ceo_passport_country, ceo_passport_number, ceo_passport_expires_on::text
     FROM foreign_company_submission WHERE user_account_id = $1 ORDER BY submitted_at DESC LIMIT 1`, [userAccountId]);
  return rows[0] ?? null;
}

async function openCase(client: PoolClient, userAccountId: string, organizationId: string, kind: Kind): Promise<string> {
  const id = randomUUID();
  const partyId = kind === "authority" ? randomUUID() : organizationId;
  if (kind === "authority") {
    // Pending until the last of the three approvals activates it (D-290).
    await client.query(
      `INSERT INTO representative_authority (representative_authority_id, organization_id, user_account_id, status,
         is_active_v1, signing_authority_status, created_at, updated_at) VALUES ($1,$2,$3,'pending',FALSE,'pending',NOW(),NOW())`,
      [partyId, organizationId, userAccountId]);
  }
  await client.query(
    `INSERT INTO verification_case (verification_case_id, party_type, party_id, user_account_id, case_kind, status, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,'in_progress',NOW(),NOW())`,
    [id, kind === "authority" ? "representative_authority" : "legal_entity", partyId, userAccountId, kind]);
  return id;
}
